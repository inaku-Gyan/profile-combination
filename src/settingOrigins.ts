import { reason, sharedKey } from "./config.js";
import { type Graph, setting } from "./graph.js";
import { ignored } from "./ignore.js";
import { definition, type Decision } from "./merge.js";
import { settingsPlan } from "./profileSettings.js";
import { builtIn, discover, role, scope, type Profile } from "./profiles.js";
import { readBindings, readSnapshot, type Environment, type Snapshot } from "./snapshot.js";
import { sharedSetting, showKey, unit, within } from "./units.js";

// This read-only snapshot accepts editor buffers and never enumerates installed
// extensions. Keep it private so no write or preview can use a draft as input.
export async function inspectSettings(env: Environment) {
  const bindings = await readBindings(env);
  const catalog = await discover(env.user, env.application, bindings, env.buffer, "inspect");
  const snap = await readSnapshot(env, catalog, bindings, "settings");
  return (id: string, text?: string) => {
    const p = catalog.profiles.get(id);
    if (text !== undefined && p && p.text?.replace(/^\uFEFF/, "") !== text) return;
    return inspectProfile(snap, id);
  };
}

export type SettingDifference = {
  key: string;
  action: "add" | "remove" | "update";
};
export interface Inspection {
  draft: boolean;
  differences: SettingDifference[];
  describe: (path: string[]) => string[];
}

// Keep the first actual route to a shared ancestor, matching the traversal
// used by the merge. A later route does not give its ancestor higher priority.
function routes(graph: Graph) {
  const paths = new Map<string, string>();
  function visit(p: Profile, path: string) {
    if (paths.has(p.id)) return;
    paths.set(p.id, path);
    for (const { profile } of graph.parents.get(p.id) ?? [])
      visit(profile, path + " ← " + profile.name);
  }
  visit(graph.root, graph.root.name);
  return paths;
}

function effect(row: Decision): SettingDifference["action"] | undefined {
  if (row.group === "unchanged") return;
  return row.local === undefined ? "add" : row.defined === undefined ? "remove" : "update";
}

function compare(snap: Snapshot, p: Profile) {
  const { graph, rows, final } = settingsPlan(snap, p.id, "apply").plans[0]!;
  const paths = routes(graph);
  const layers = graph.order.map((profile) => {
    const item = snap.items.get(profile.id)!;
    const { own, remove } = definition(snap, item, "settings");
    return { profile, own, remove, ignore: item.ignore };
  });
  const differences: SettingDifference[] = [];
  for (const row of rows) {
    const action = effect(row);
    if (action) differences.push({ key: row.key, action });
  }

  // A declaration for a parent can supersede an earlier child, or vice versa.
  // Look at the surviving merge units before attributing a value or a removal.
  function describe(key: string): string[] {
    const matching = rows.filter(
      (r) =>
        (r.local !== undefined || r.defined !== undefined) &&
        (within(r.key, key) || within(key, r.key)),
    );
    const row = matching.length === 1 ? matching[0] : undefined;
    const focus = row && within(key, row.key) ? row.key : key;
    const values = [...final.keys()].filter((k) => within(k, focus));
    const providers = new Map<string, Profile>();
    const contributors = new Set<Profile>();
    const history: string[] = [];
    let removedBy: Profile | undefined;
    const relevant = (k: string) => setting(k) && (within(k, focus) || within(focus, k));
    for (const { profile, own, remove, ignore } of layers) {
      if (ignored(ignore, focus)) {
        history.push(profile.name + " ignores its local value");
        continue;
      }
      for (const mask of remove) {
        if (!relevant(mask)) continue;
        contributors.add(profile);
        if (within(focus, mask)) removedBy = profile;
        history.push(profile.name + " removes " + showKey(mask));
      }
      const supplied = [...own.keys()].filter(relevant);
      if (!supplied.length) continue;
      contributors.add(profile);
      for (const k of supplied) if (final.has(k)) providers.set(k, profile);
      history.push(profile.name + (role(profile) === "target" ? " overrides" : " supplies"));
    }
    const winners = new Set(values.map((k) => providers.get(k)).filter((v) => v !== undefined));
    const source = (profile: Profile) =>
      profile === p ? "Local override" : "Inherited from " + profile.name;
    const changed = matching.filter(effect).length;
    if (!row || !within(key, row.key)) {
      const summary = [...winners].map(source);
      const removed = matching.filter((r) => effect(r) === "remove").length;
      if (removed) summary.push(removed + " to remove");
      return [
        "Merged settings in " + p.name + (summary.length ? " · " + summary.join(" · ") : ""),
        changed
          ? changed +
            " of " +
            matching.length +
            " managed entries " +
            (changed === 1 ? "differs" : "differ") +
            " from the definition."
          : matching.length
            ? "Matches the definition."
            : "No managed entries.",
        "Hover over a child setting to see its source.",
      ];
    }

    const origin = values.length
      ? [...winners].map(source).join(" · ")
      : removedBy
        ? "Removed by " + removedBy.name
        : "Extra local setting · No definition";
    const action = effect(row);
    const lines = [
      origin,
      !action
        ? "Matches the definition."
        : action === "add"
          ? "Missing from current settings. Apply will add it."
          : action === "remove"
            ? "Absent from the definition. Apply will remove it."
            : "Differs from the definition. Apply will update it.",
    ];
    if (focus !== key) lines.push("Compared as a whole · " + showKey(focus));
    if (!values.length && removedBy) winners.add(removedBy);
    for (const profile of winners) if (profile !== p) lines.push(paths.get(profile.id)!);
    for (const profile of contributors)
      if (
        profile !== p &&
        !winners.has(profile) &&
        !graph.parents.get(p.id)?.some((edge) => edge.profile === profile)
      )
        lines.push("Also considered · " + paths.get(profile.id)!);
    if (history.length > 1) lines.push("Low to high priority · " + history.join(" → "));
    else if (history.length && !contributors.size) lines.push(history[0]!);
    return lines;
  }
  return { differences, describe, draft: graph.order.some((profile) => profile.unsaved) };
}

function inspectProfile(snap: Snapshot, id: string): Inspection | undefined {
  const item = snap.items.get(id);
  if (!item) return;
  const { p, ignore } = item;
  const { catalog } = snap;
  const base = snap.items.get(builtIn)!;
  let draft = !!(p.unsaved || base.p.unsaved);
  let result: ReturnType<typeof compare> | undefined;
  let problem: string | undefined;
  try {
    for (const local of [base, item]) {
      const issue =
        local.p.problems[0] ?? local.issues.find((i) => i.name.endsWith("settings"))?.message;
      if (issue) throw new Error(local.p.name + " · " + issue);
    }
    if (role(p) === "target" && scope(p).settings) result = compare(snap, p);
    draft ||= !!result?.draft;
  } catch (error) {
    problem = reason(error);
  }

  function describe(path: string[]): string[] {
    if (problem) return ["Cannot trace this setting.", problem];
    const shared = sharedSetting(path, catalog.shared);
    if (shared !== undefined) {
      const explanation =
        shared === sharedKey
          ? "VS Code manages the sharing list."
          : shared === "mcp"
            ? "Legacy MCP settings stay local."
            : snap.env.application?.includes(shared)
              ? "VS Code manages this application setting."
              : "VS Code shares this setting across profiles.";
      return ["Protected · Apply keeps this setting.", explanation];
    }
    const key = unit(path);
    if (ignored(ignore, key)) {
      const rules: string[] = [];
      if (ignored(new Set(catalog.globalIgnore.settings.map(unit)), key))
        rules.push("Global ignore");
      if (ignored(new Set(p.config.settings.ignore.map(unit)), key)) rules.push("Local ignore");
      return [
        rules.join(" · "),
        "Apply keeps the local value. This profile does not supply it to others.",
      ];
    }
    if (role(p) === "root" || p.id === builtIn)
      return [
        "Local source · " + p.name,
        "The current setting is the definition. Apply only updates downstream profiles.",
      ];
    return (
      result?.describe(key) ?? [
        "Settings management is off for " + p.name + ".",
        "Apply keeps this setting.",
      ]
    );
  }
  return { draft, differences: result?.differences ?? [], describe };
}
