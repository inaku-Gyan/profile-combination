import { sizeWarning } from "./apply.js";
import { join } from "node:path";
import { findNodeAtLocation, getNodeValue, type Node, type JSONPath } from "jsonc-parser";
import {
  fromSettings,
  isExtension,
  object,
  prefix,
  reason,
  refKey,
  globalKeys,
  globalConfig,
  resourceNames,
  controlNames,
  controlKey,
  language,
  settingsTree,
  sharedKey,
  type Document,
  type Source,
  type TextSpan,
} from "./config.js";
import { bindingKey, type Bindings } from "./graph.js";
import { preview, groupedProblems } from "./plan.js";
import {
  builtIn,
  candidates,
  readProfiles,
  role,
  selectProfiles,
  trimShared,
  sharedSettings,
  type Catalog,
  type Profile,
} from "./profiles.js";
import {
  bindingPath,
  fileOf,
  readBindings,
  readSnapshot,
  type Environment,
  type Snapshot,
} from "./snapshot.js";
import { stateKey } from "./state.js";
import { showKey, pathOf, unit } from "./units.js";

export type Category = "error" | "warning" | "blocker";
export interface Finding {
  category: Category;
  profile: string;
  message: string;
  location?: { file: string; line: number; character: number; length: number };
}
export interface Report {
  checked: number;
  findings: Finding[];
  files: Set<string>;
}
type ReportIssue = (
  p: Profile,
  category: Category,
  message: string,
  path?: JSONPath,
  key?: boolean,
) => void;

const sourcesKey = prefix + "sources";
const idKey = prefix + "id";
const rootKey = prefix + "root";

function location(p: Profile, span: TextSpan) {
  const body = p.text!.replace(/^\uFEFF/, "");
  const prior = body.slice(0, span.offset).split(/\r\n?|\n/);
  const remaining = body.slice(span.offset).split(/\r|\n/, 1)[0]!.length;
  return {
    file: fileOf(p),
    line: prior.length - 1,
    character: prior.at(-1)!.length,
    length: Math.min(remaining, Math.max(1, span.length)),
  };
}

// Missing properties point at their enclosing object. Never put a setting
// value or the encoded state into the diagnostic text.
function token(root: Node, path: JSONPath, key: boolean) {
  let node = root;
  for (const step of path) {
    const child = findNodeAtLocation(node, [step]);
    if (!child) break;
    node = child;
  }
  return key && node.parent?.type === "property" ? node.parent.children![0]! : node;
}

function checkPlacement(p: Profile, report: ReportIssue) {
  function inspect(name: string, path: string[]) {
    if (!controlKey(name)) return;
    const warn = (message: string) => report(p, "warning", message, path, true);
    if (path.length > 1) warn("Move " + name + " out of the language block. It is ignored here.");
    else if (!controlNames.has(name))
      report(
        p,
        "error",
        "Unknown Profile Combination setting. Check the spelling of " + name + ".",
        path,
        true,
      );
    else if (p.id === builtIn && [sourcesKey, idKey, stateKey, rootKey].includes(name))
      warn("Default is a source only. Move " + name + " to an ordinary profile.");
    else if (p.id !== builtIn && globalKeys.includes(name))
      warn("Move " + name + " to Default's settings.json.");
  }
  for (const [name, value] of Object.entries(p.data)) {
    inspect(name, [name]);
    if (language(name) && object(value))
      for (const child of Object.keys(value)) inspect(child, [name, child]);
  }
}

function sourcePath(p: Profile, source: Source) {
  // Invalid entries can have been skipped while collecting valid references.
  return [sourcesKey, (p.data[sourcesKey] as unknown[]).indexOf(source)];
}
function references(catalog: Catalog, bindings: Bindings, report: ReportIssue) {
  const visited = new Set<Profile>();
  const stack: Profile[] = [];
  function visit(p: Profile) {
    if (visited.has(p)) return;
    visited.add(p);
    stack.push(p);
    if (p.config.id && candidates(catalog, { id: p.config.id }).length > 1)
      report(p, "error", "Duplicate custom ID. Choose a unique profileCombination.id.", [idKey]);
    const used = new Set<Profile>();
    for (const source of p.config.sources) {
      const path = sourcePath(p, source);
      const ref = refKey(source);
      const problem = (message: string) =>
        report(p, "error", message, [
          ...path,
          "profile" in source ? "profile" : "id" in source ? "id" : "builtin",
        ]);
      const matches = candidates(catalog, source);
      if (matches.length !== 1) {
        problem(
          (matches.length ? "Ambiguous" : "Missing") +
            " source " +
            ref +
            ". Check the name or ID. Declare a root or target first.",
        );
        continue;
      }
      const parent = matches[0]!;
      if (role(parent) === "inactive")
        problem("Declare " + parent.name + " as a root or a target first.");
      if (used.has(parent))
        problem("Duplicate source " + parent.name + ". Keep a single reference.");
      used.add(parent);
      const saved = bindings[bindingKey(p.id, source)];
      if (saved && saved !== parent.id)
        problem(
          "The local identity of " + ref + " changed. Review its binding in Manage Profiles.",
        );
      const start = stack.indexOf(parent);
      if (start !== -1) {
        problem(
          "Circular inheritance. Remove a reference from " +
            [...stack.slice(start), parent].map((item) => item.name).join(" → ") +
            ".",
        );
      } else visit(parent);
    }
    stack.pop();
  }
  for (const p of catalog.profiles.values()) visit(p);
}

function readiness(snap: Snapshot, report: ReportIssue) {
  const batch = preview(snap);
  for (const conflict of preview(snap, { mode: "import" }).conflicts) {
    const p = snap.items.get(conflict.path.at(-1)!)!.p;
    const names = conflict.path.map((id) => snap.items.get(id)!.p.name);
    const key = conflict.key;
    const path = isExtension(key) ? [sourcesKey] : pathOf(key);
    report(
      p,
      "blocker",
      "Choose how to resolve " +
        showKey(key) +
        " before importing current settings. " +
        names.join(" → "),
      Object.hasOwn(p.data, path[0]!) ? path : [sourcesKey],
      true,
    );
  }
  for (const plan of batch.plans) {
    for (const { reason, ids } of groupedProblems(plan.ops.skipped))
      report(
        plan.item.p,
        "blocker",
        "Apply · " + reason + " Affected: " + ids.join(", "),
        [sourcesKey],
        true,
      );
  }
  for (const [id, issues] of batch.invalidDependencies) {
    const p = snap.items.get(id)!.p;
    for (const [key, msg] of issues) {
      const index = p.config.extensions.remove.indexOf(key);
      report(p, "error", msg, index < 0 ? [sourcesKey] : [prefix + "extensions", "remove", index]);
    }
  }
  for (const [id, problem] of batch.errors) {
    if (batch.invalidDependencies.has(id)) continue;
    const p = snap.items.get(id)!.p;
    // Invalid references and files already have precise diagnostics.
    if (
      p.problems.length ||
      snap.items.get(id)?.stateIssue?.message === problem ||
      problem === "A required profile is unavailable."
    )
      continue;
    if (
      ![...snap.items.values()].some(
        (item) => item.p.problems.length && problem.startsWith(item.p.name + ": "),
      )
    )
      report(p, "blocker", problem, [sourcesKey], true);
  }
}

export async function validate(
  env: Environment,
  buffer?: (file: string) => string | undefined,
): Promise<Report> {
  const findings: Finding[] = [];
  const files = new Set([join(env.user, "globalStorage", "storage.json"), bindingPath(env)]);
  if (env.extensions) files.add(join(env.extensions, "extensions.json"));
  const general = (message: string) =>
    findings.push({ profile: "Local desktop", category: "blocker", message });
  const profiles = await readProfiles(env.user, general);
  let bindings: Bindings = {};
  try {
    bindings = await readBindings(env);
  } catch {
    general("Local identity bindings could not be read. Check the extension's bindings.json.");
  }
  const drafts = selectProfiles(profiles, buffer, bindings);
  const catalog: Catalog = {
    profiles,
    shared: sharedSettings({}, env.application),
    ...globalConfig({}),
  };
  const roots = new Map<Profile, Node>();
  const invalid = new Set<Profile>();
  const report: ReportIssue = (p, category, message, path = [], key = false) => {
    const finding: Finding = { profile: p.name, category, message };
    const root = roots.get(p);
    if (root) finding.location = location(p, token(root, path, key));
    if (category === "error") invalid.add(p);
    findings.push(finding);
  };
  const base = profiles.get(builtIn)!;
  for (const p of profiles.values()) {
    if (p.id !== builtIn && !p.sharedExtensions) files.add(join(p.dir, "extensions.json"));
    if (!p.sharedSettings) for (const message of p.problems) report(p, "error", message);
    if (p.sharedSettings) {
      p.data = base.data;
      continue;
    }
    const file = fileOf(p);
    files.add(file);

    if (p.text === undefined) continue;
    const size = sizeWarning(p.text);
    if (size) report(p, "warning", size);
    const tree = settingsTree(p.text, (span, message) => {
      invalid.add(p);
      findings.push({ profile: p.name, category: "error", message, location: location(p, span) });
    });
    if (tree) roots.set(p, tree);
    if (drafts.has(p) || env.dirty?.(file))
      report(p, "blocker", "Unsaved settings. Save or discard changes before syncing.");
    if (!tree) continue;
    p.data = getNodeValue(tree) as Document;
    checkPlacement(p, report);
    if (p === base) {
      try {
        catalog.shared = sharedSettings(p.data, env.application);
      } catch (error) {
        report(p, "error", reason(error), [sharedKey]);
      }
      Object.assign(
        catalog,
        globalConfig(p.data, ([name, ...path], msg) =>
          report(p, "error", msg, [prefix + name, ...path]),
        ),
      );
      for (const resource of resourceNames) {
        const key = prefix + resource;
        const value = p.data[key];
        if (!object(value)) continue;
        for (const field of ["remove", resource === "settings" ? "override" : "install"]) {
          if (value[field] === undefined) continue;
          report(
            p,
            "warning",
            "Default is read-only. Only ignore applies here.",
            [key, field],
            true,
          );
        }
      }
    }
    p.config = fromSettings(
      p.data,
      ([name, ...path], msg) => report(p, "error", msg, [prefix + name, ...path]),
      p === base,
    );
  }
  trimShared(profiles);
  for (const p of profiles.values())
    if (p.sharedSettings) for (const message of p.problems) report(p, "error", message);
  references(catalog, bindings, report);
  // Use the same read-only inputs as sync, with the editor overlay already applied.
  const { dirty: _dirty, ...clean } = env;
  const initial = new Map([...profiles.values()].map((p) => [p, p.problems.length]));
  const snap = await readSnapshot(clean, catalog, bindings);
  for (const p of profiles.values()) {
    for (const message of p.problems.slice(initial.get(p)))
      report(p, "error", message, [stateKey], true);
    if (p.sharedSettings) continue; // The same settings file was checked on Default.
    const stateIssue = snap.items.get(p.id)!.stateIssue;
    if (stateIssue)
      report(
        p,
        stateIssue.kind === "legacy" ? "warning" : "error",
        stateIssue.message,
        [stateKey],
        true,
      );
    for (const issue of snap.items.get(p.id)!.issues) {
      const owner = globalKeys.includes(issue.name) ? base : p;
      const options = owner.data[issue.name];
      const list = object(options) ? options[issue.field] : undefined;
      if (issue.field === "override")
        report(
          owner,
          "error",
          issue.message,
          [issue.name, issue.field, ...pathOf(issue.key)],
          true,
        );
      else if (Array.isArray(list))
        list.forEach((entry: unknown, index) => {
          const key = issue.name.endsWith(".extensions")
            ? isExtension(entry)
              ? entry.toLowerCase()
              : undefined
            : typeof entry === "string" || Array.isArray(entry)
              ? unit(entry)
              : undefined;
          if (key === issue.key)
            report(owner, "error", issue.message, [issue.name, issue.field, index]);
        });
    }
    if (invalid.has(p) && !p.problems.length) p.problems.push("Invalid configuration.");
  }
  if (!invalid.has(base)) readiness(snap, report);
  return { checked: profiles.size, findings, files };
}
