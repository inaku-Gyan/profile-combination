import { join } from "node:path";
import { findNodeAtLocation, getNodeValue, type Node, type JSONPath } from "jsonc-parser";
import {
  fromSettings,
  object,
  prefix,
  reason,
  refKey,
  rules,
  settingsTree,
  sharedKey,
  type Document,
  type Source,
  type TextSpan,
} from "./config.js";
import { bindingKey, trace, type Bindings } from "./graph.js";
import { buildPlan, definitions, direct, extensionProblem } from "./plan.js";
import {
  builtIn,
  candidates,
  readProfiles,
  sharedSettings,
  type Catalog,
  type Profile,
} from "./profiles.js";
import {
  bindingPath,
  eligible,
  fileOf,
  readBindings,
  readSnapshot,
  type Environment,
  type Snapshot,
} from "./snapshot.js";
import { stateKey } from "./state.js";
import { language } from "./units.js";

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
const rulesKey = prefix + "mergeRules";
const idKey = prefix + "id";
const controls = [idKey, sourcesKey, prefix + "exclude", stateKey, rulesKey];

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
    if (!name.toLowerCase().startsWith(prefix.toLowerCase())) return;
    const warn = (message: string) => report(p, "warning", message, path, true);
    if (!controls.includes(name))
      warn("Unknown Profile Combination setting. Check the spelling of " + name + ".");
    else if (path.length > 1)
      warn("Move " + name + " out of the language block. It is ignored here.");
    else if (p.id === builtIn && name !== rulesKey)
      warn("Default is a source only. Move " + name + " to an ordinary profile.");
    else if (p.id !== builtIn && name === rulesKey)
      warn("Move profileCombination.mergeRules to Default's settings.json.");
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
          (matches.length ? "Ambiguous" : "Missing") + " source " + ref + ". Check the name or ID.",
        );
        continue;
      }
      const parent = matches[0]!;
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
  const defs = definitions(snap);
  const conflicts = new Set<string>();
  for (const item of snap.items.values()) {
    if (!eligible(item)) continue;
    const p = item.p;
    let graph;
    try {
      graph = trace(snap.catalog, p, snap.bindings);
    } catch {
      // The field-level checks already reported the broken node or edge.
      continue;
    }
    const blocked = (message: string) => report(p, "blocker", message, [sourcesKey], true);
    try {
      for (const c of direct(graph, snap)) {
        const key = JSON.stringify(c.path);
        if (conflicts.has(key)) continue;
        conflicts.add(key);
        const names = c.path.map((id) => snap.items.get(id)!.p.name);
        const child = snap.items.get(c.path.at(-1)!)!.p;
        report(
          child,
          "blocker",
          "Direct changes on the same path stop sync. Review " +
            names.join(" → ") +
            " in Sync Profiles.",
          [sourcesKey],
          true,
        );
      }
      if (
        p.config.sources.some((s) => s.extensions) ||
        item.state?.definition.sources.some((s) => s.extensions)
      ) {
        const problem = extensionProblem(graph, snap);
        if (problem) blocked(problem);
        if (problem && !p.sharedExtensions) continue;
      }
      const plan = buildPlan(snap, graph, defs);
      for (const [id, message] of plan.ops.skipped) blocked(id + " · " + message);
    } catch (error) {
      blocked(reason(error));
    }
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
  const catalog: Catalog = { profiles, shared: sharedSettings({}, env.application), rules: {} };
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
    for (const message of p.problems) report(p, "error", message);
    if (p.sharedSettings) {
      p.data = base.data;
      continue;
    }
    const file = fileOf(p);
    files.add(file);
    const draft = buffer?.(file);
    if (draft !== undefined) p.text = draft;
    if (p.text === undefined) continue;
    const tree = settingsTree(p.text, (span, message) => {
      invalid.add(p);
      findings.push({ profile: p.name, category: "error", message, location: location(p, span) });
    });
    if (tree) roots.set(p, tree);
    if (draft !== undefined || env.dirty?.(file))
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
      if (p.data[rulesKey] !== undefined)
        catalog.rules = rules(p.data[rulesKey], (path, msg) =>
          report(p, "error", msg, [rulesKey, ...path]),
        );
    } else {
      p.config = fromSettings(p.data, ([name, ...path], msg) =>
        report(p, "error", msg, [prefix + name, ...path]),
      );
    }
  }
  let bindings: Bindings = {};
  try {
    bindings = await readBindings(env);
  } catch {
    general("Local identity bindings could not be read. Check the extension's bindings.json.");
  }
  references(catalog, bindings, report);
  // Use the same read-only inputs as sync, with the editor overlay already applied.
  const { dirty: _dirty, ...clean } = env;
  const initial = new Map([...profiles.values()].map((p) => [p, p.problems.length]));
  const snap = await readSnapshot(clean, catalog, bindings);
  for (const p of profiles.values()) {
    for (const message of p.problems.slice(initial.get(p)))
      report(p, "error", message, [stateKey], true);
    if (invalid.has(p) && !p.problems.length) p.problems.push("Invalid configuration.");
  }
  if (!invalid.has(base)) readiness(snap, report);
  return { checked: profiles.size, findings, files };
}
