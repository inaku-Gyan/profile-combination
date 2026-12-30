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
  managedControl,
  language,
  settingsTree,
  sharedKey,
  type Document,
  type Source,
  type TextSpan,
} from "./config.js";
import { bindingKey, type Bindings, type Resource } from "./graph.js";
import { preview, groupedProblems, type Batch, type Plan } from "./plan.js";
import { settingDiffers } from "./profileSettings.js";
import { extrasPending } from "./requirements.js";
import {
  builtIn,
  candidates,
  readProfiles,
  role,
  scope,
  selectProfiles,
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
import { pathOf, unit } from "./units.js";

export type Category = "error" | "warning" | "blocker";
export interface Finding {
  category: Category;
  profile: string;
  message: string;
  location?: { file: string; line: number; character: number; length: number };
}
interface ProfileDifferences {
  profile: string;
  settings: number;
  extensions: number;
  pending: number;
  unavailable: Resource[];
}
export interface Report {
  checked: number;
  findings: Finding[];
  differences: ProfileDifferences[];
  incomplete: boolean;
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
// value into the diagnostic text.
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
    if (!managedControl(name)) return;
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
    else if (p.id === builtIn && [sourcesKey, idKey, rootKey].includes(name))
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

function readiness(snap: Snapshot, batch: Batch, report: ReportIssue) {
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
    if (p.problems.length || problem === "A required profile is unavailable.") continue;
    if (
      ![...snap.items.values()].some(
        (item) => item.p.problems.length && problem.startsWith(item.p.name + ": "),
      )
    )
      report(p, "blocker", problem, [sourcesKey], true);
  }
}

// A malformed source or rule must not turn a partial definition into a
// difference. A problem confined to one resource still allows the other one.
function affectedResources(p: Profile, [key, index]: JSONPath) {
  if (key === sharedKey) return ["settings"] as const;
  for (const name of resourceNames)
    if (key === prefix + name || key === prefix + "global." + name) return [name];
  const sources = p.data[sourcesKey];
  if (key === sourcesKey && Array.isArray(sources) && typeof index === "number") {
    const source: unknown = sources[index];
    if (object(source) && (source.settings === true || source.extensions === true))
      return resourceNames.filter((name) => source[name] !== false);
  }
  return resourceNames;
}

function countExtensions(row: ProfileDifferences, plan: Plan, snap: Snapshot) {
  const { ops, expansion } = plan;
  const pending = extrasPending(expansion, plan.item.installed, snap.items.get(builtIn)!.installed);
  row.extensions = ops.missing.length;
  // Apply defers *all* removals until it verifies missing packages. An explicit
  // local removal is already a known difference, even when Apply has to wait.
  const removed = new Set(plan.config.extensions.remove);
  for (const id of ops.pendingRemovals ?? ops.removals) {
    if (expansion.contradictions.has(id) || expansion.problems.has(id)) continue;
    if (pending && !removed.has(id)) row.pending++;
    else row.extensions++;
  }
  if (expansion.contradictions.size || expansion.problems.size) row.unavailable.push("extensions");
}

function compareDefinitions(
  snap: Snapshot,
  batch: Batch | undefined,
  invalid: Map<Profile, Set<Resource>>,
  uncertainReferences: boolean,
) {
  const differences: ProfileDifferences[] = [];
  const base = snap.items.get(builtIn)!.p;
  const plans = new Map(batch?.plans.map((plan) => [plan.item.p.id, plan]));
  for (const { p } of snap.items.values()) {
    if (role(p) !== "target") continue;
    const enabled = scope(p);
    const row: ProfileDifferences = {
      profile: p.name,
      settings: 0,
      extensions: 0,
      pending: 0,
      unavailable: [],
    };
    for (const resource of resourceNames) {
      if (!enabled[resource]) continue;
      // Reuse the normal offline pass. If a full plan could not be built,
      // isolate each resource on the same snapshot, including editor buffers.
      const plan = plans.get(p.id) ?? preview(snap, { target: { id: p.id, resource } }).plans[0];
      if (
        !plan ||
        invalid.get(base)?.has(resource) ||
        plan.graph.order.some((node) => invalid.get(node)?.has(resource)) ||
        (uncertainReferences && p.config.sources.some((ref) => ref[resource])) ||
        (resource === "extensions" && plan.extensionsUnavailable)
      ) {
        row.unavailable.push(resource);
      } else if (resource === "settings") {
        row.settings = plan.rows.filter(settingDiffers).length;
      } else countExtensions(row, plan, snap);
    }
    if (row.settings || row.extensions || row.pending || row.unavailable.length)
      differences.push(row);
  }
  return differences;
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
  const uncertainReferences = findings.length > 0;
  const drafts = selectProfiles(profiles, buffer, bindings);
  const catalog: Catalog = {
    profiles,
    shared: sharedSettings({}, env.application),
    ...globalConfig({}),
  };
  const roots = new Map<Profile, Node>();
  const invalid = new Map<Profile, Set<Resource>>();
  const report: ReportIssue = (p, category, message, path = [], key = false) => {
    const finding: Finding = { profile: p.name, category, message };
    const root = roots.get(p);
    if (root) finding.location = location(p, token(root, path, key));
    if (category === "error") {
      const affected = invalid.get(p) ?? new Set<Resource>();
      for (const resource of affectedResources(p, path)) affected.add(resource);
      invalid.set(p, affected);
    }
    findings.push(finding);
  };
  const base = profiles.get(builtIn)!;
  for (const p of profiles.values()) {
    if (p.id !== builtIn) files.add(join(p.dir, "extensions.json"));
    for (const message of p.problems) report(p, "error", message);
    const file = fileOf(p);
    files.add(file);

    if (p.text === undefined) continue;
    const size = sizeWarning(p.text);
    if (size) report(p, "warning", size);
    const tree = settingsTree(p.text, (span, message) => {
      invalid.set(p, new Set(resourceNames));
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
  references(catalog, bindings, report);
  // Use the same read-only inputs as sync, with the editor overlay already applied.
  const { dirty: _dirty, ...clean } = env;
  const initial = new Map([...profiles.values()].map((p) => [p, p.problems.length]));
  const snap = await readSnapshot(clean, catalog, bindings);
  for (const p of profiles.values()) {
    for (const message of p.problems.slice(initial.get(p)))
      report(p, "error", message, [sourcesKey], true);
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
  }
  const batch = invalid.size ? undefined : preview(snap);
  const differences = compareDefinitions(snap, batch, invalid, uncertainReferences);
  // The existing configuration checks reject a broken profile as a whole.
  for (const p of invalid.keys()) if (!p.problems.length) p.problems.push("Invalid configuration.");
  if (!invalid.has(base)) readiness(snap, batch ?? preview(snap), report);
  const incomplete =
    uncertainReferences || invalid.size > 0 || differences.some((d) => d.unavailable.length > 0);
  return { checked: profiles.size, findings, differences, incomplete, files };
}
