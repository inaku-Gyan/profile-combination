import { check, reason, refKey, type Config } from "./config.js";
import { operations, type Operations } from "./extensions.js";
import {
  pathFrom,
  fingerprint,
  differences,
  digests,
  layers,
  setting,
  trace,
  type Conflict,
  type Graph,
  type Resource,
  type Units,
} from "./graph.js";
import {
  combine,
  compare,
  definition,
  kind,
  type Decision,
  type Definition,
  type Selection,
} from "./merge.js";
import { builtIn, writable, type Profile } from "./profiles.js";
import {
  sourceUpdate,
  eligible,
  invalidExclusions,
  globalExclusionMessage,
  type Local,
  type Snapshot,
} from "./snapshot.js";
import { checkpoint, type State } from "./state.js";
import {
  within,
  managed,
  pathOf,
  excluded,
  overlay,
  regroup,
  remove,
  settingContent,
} from "./units.js";

export interface Plan {
  item: Local;
  graph: Graph;
  rows: Decision[];
  final: Units;
  state: State;
  ops: Operations;
  notes: string[];
  restore: boolean;
}
export interface Batch {
  mode: "sync" | "restore";
  plans: Plan[];
  errors: Map<string, string>;
  conflicts: Conflict[];
  metadata: Map<string, State>;
  pending: number;
}
export interface Request {
  restore?: Set<string>;
  decisions?: Map<string, Map<string, Selection>>;
}

function observedKey(p: Profile) {
  return p.id === builtIn ? "builtin" : refKey({ profile: p.name });
}
function observed(graph: Graph, snap: Snapshot) {
  const seen: State["observed"] = {};
  for (const p of graph.order)
    if (p.id === builtIn || p.sharedSettings) {
      const item = snap.items.get(p.id)!;
      seen[observedKey(p)] = {
        result: digests(item.raw),
        content: settingContent(item.raw),
        tracksExtensions: !item.extensionIssue && !p.sharedExtensions,
      };
    }
  return seen;
}
function requiresGlobalInventory(snap: Snapshot, p: Profile) {
  return (
    p.config.exclude.extensions.length || snap.items.get(p.id)?.state?.globalExtensions?.length
  );
}
function checkSourceFiles(graph: Graph, snap: Snapshot) {
  const root = snap.items.get(graph.root.id)!;
  for (const p of layers(graph, "settings")) {
    if (p.id === builtIn || p.sharedSettings) {
      const previous = root.state?.observed[observedKey(p)];
      if (previous && Object.keys(previous.result).some(setting))
        check(snap.items.get(builtIn)!.p.text !== undefined, "Missing settings file for Default.");
    } else check(p.text !== undefined, "Missing settings file for " + p.name);
  }
}
function direct(graph: Graph, snap: Snapshot) {
  const changed = new Map<string, string[]>();
  const root = snap.items.get(graph.root.id)!;
  for (const p of graph.order) {
    const local = snap.items.get(p.id)!;
    const previous = local.state ?? root.state?.observed[observedKey(p)];
    if (!previous) continue;
    const edited = previous.content !== settingContent(local.raw);
    const delta = differences(previous.result, digests(local.raw)).filter((k) =>
      setting(k)
        ? edited
        : previous.tracksExtensions &&
          !p.sharedExtensions &&
          !local.extensionIssue &&
          !snap.globalExtensions.has(k) &&
          !local.state?.globalExtensions?.includes(k),
    );
    if (delta.length) changed.set(p.id, delta);
  }
  return changed;
}

function markConflicts(graph: Graph, snap: Snapshot, rows: Decision[]) {
  const changed = direct(graph, snap);
  const edits = changed.get(graph.root.id);
  if (!edits) return;
  for (const row of rows) {
    if (row.waitingFor || !row.localChange || !row.sourceChange) continue;
    const key = row.key;
    const related = (k: string) => within(k, key) || within(key, k);
    if (!edits.some(related)) continue;
    // Values compare by canonical content. For extensions only membership matters.
    if (
      setting(key)
        ? row.local === row.upstream ||
          (row.local !== undefined &&
            row.upstream !== undefined &&
            fingerprint(row.local) === fingerprint(row.upstream))
        : (row.local === undefined) === (row.upstream === undefined)
    )
      continue;
    const resource = kind(key);
    const origin = layers(graph, resource)
      .reverse()
      .find((p) => changed.get(p.id)?.some(related));
    if (!origin) continue;
    const path = pathFrom(graph, origin.id, resource);
    if (path) row.conflict = path;
  }
}
function definitions(snap: Snapshot) {
  const defs = new Map<string, Definition>();
  for (const [id, item] of snap.items) {
    const { p, raw, state } = item;
    const current = definition(p.config, raw, state);
    // Repartitioning unchanged inherited settings cannot make them local overrides.
    if (state && state.content === settingContent(raw)) {
      for (const key of current.own.keys()) if (setting(key)) current.own.delete(key);
      for (const [key, value] of regroup(state.definition.own, snap.catalog.rules))
        if (setting(key) && managed(pathOf(key), snap.catalog.shared)) current.own.set(key, value);
      current.exclude.settings = p.config.exclude.settings;
    }
    defs.set(id, current);
  }
  return defs;
}
function extensionProblem(graph: Graph, snap: Snapshot) {
  const p = graph.root;
  if (p.sharedExtensions) return "Extensions are shared with Default.";
  for (const source of [p, ...layers(graph, "extensions")]) {
    const message = snap.items.get(source.id)!.extensionIssue;
    if (message) return message;
  }
  return "";
}
function buildPlan(
  snap: Snapshot,
  graph: Graph,
  defs: Map<string, Definition>,
  selections?: Map<string, Selection>,
  waiting?: ReadonlyMap<string, string[]>,
): Plan {
  const p = graph.root;
  writable(p);
  const item = snap.items.get(p.id)!;
  const old = item.state?.sourceOnly ? undefined : item.state;
  const notes = [...item.skipped];
  checkSourceFiles(graph, snap);
  for (const parent of layers(graph, "settings"))
    notes.push(...snap.items.get(parent.id)!.skipped.map((x) => parent.name + " · " + x));
  const block = new Set<Resource>();
  const extIssue = extensionProblem(graph, snap);
  if (extIssue) {
    // An unreadable inventory is not an empty source. Preserve the complete recovery point.
    check(
      p.sharedExtensions ||
        !(
          p.config.sources.some((s) => s.extensions) ||
          old?.definition.sources.some((s) => s.extensions)
        ),
      extIssue,
    );
    block.add("extensions");
    if (
      p.config.sources.some((s) => s.extensions) ||
      old?.definition.sources.some((s) => s.extensions)
    )
      notes.push(extIssue);
  }
  const from = combine(graph, defs, old, snap.globalExtensions, waiting);
  const preview = compare(
    p.config,
    item.raw,
    from,
    item.state,
    selections,
    block,
    snap.globalExtensions,
  );
  markConflicts(graph, snap, preview.rows);
  const state: State = {
    ...preview.baseline,
    content: settingContent(preview.final),
    tracksExtensions: !block.has("extensions"),
    sourceOnly: false,
    observed: observed(graph, snap),
    pending: [],
  };
  const ops = operations(
    item.installed,
    snap.items.get(builtIn)!.installed,
    item.raw,
    preview.final,
  );
  if (!snap.env.run)
    for (const action of ops.actions.splice(0))
      ops.skipped.set(action.id, "Local desktop CLI unavailable.");
  for (const [id, msg] of ops.skipped) notes.push(id + " · " + msg);
  return {
    item,
    graph,
    notes,
    ops,
    rows: preview.rows,
    state,
    final: preview.final,
    restore: false,
  };
}

export function preview(snap: Snapshot, request: Request = {}): Batch {
  const batch: Batch = {
    mode: request.restore === undefined ? "sync" : "restore",
    plans: [],
    conflicts: [],
    errors: new Map(),
    metadata: new Map(),
    pending: 0,
  };
  // An empty or invalid restore selection must never fall through to sync.
  if (request.restore !== undefined) {
    for (const id of request.restore) {
      try {
        const item = snap.items.get(id);
        check(item, "Unknown recovery target.");
        batch.plans.push(restorePlan(snap, item));
      } catch (e) {
        batch.errors.set(id, reason(e));
      }
    }
    return batch;
  }
  const graphs: Graph[] = [];
  const base = snap.items.get(builtIn)!;
  if (base.p.problems.length) batch.errors.set(builtIn, base.p.problems.join(" "));
  for (const item of snap.items.values()) {
    const p = item.p;
    if (p.uncertainScope) batch.errors.set(p.id, p.problems.join(" "));
    if (!eligible(item)) continue;
    try {
      const graph = trace(snap.catalog, p, snap.bindings);
      for (const node of graph.order) {
        const invalid = invalidExclusions(snap, node.config);
        if (invalid.length)
          batch.errors.set(node.id, invalid.map(globalExclusionMessage).join(" "));
        if (base.extensionIssue && requiresGlobalInventory(snap, node))
          batch.errors.set(node.id, "Cannot verify global extensions. " + base.extensionIssue);
      }
      graphs.push(graph);
    } catch (e) {
      batch.errors.set(p.id, reason(e));
    }
  }
  const defs = definitions(snap);
  const waiting = new Map<string, string[]>();
  for (const graph of graphs.sort((a, b) => a.order.length - b.order.length)) {
    const id = graph.root.id;
    if (batch.errors.has(id)) continue;
    try {
      check(!graph.order.some((p) => batch.errors.has(p.id)), "A required profile is unavailable.");
      const plan = buildPlan(snap, graph, defs, request.decisions?.get(id), waiting);
      defs.set(id, plan.state.definition);
      batch.plans.push(plan);
      const undecided = plan.rows.filter((r) => !r.choice);
      batch.pending += undecided.length;
      waiting.set(
        id,
        undecided.map((r) => r.key),
      );
      for (const row of undecided)
        if (row.conflict) batch.conflicts.push({ key: row.key, path: row.conflict });
      for (const p of graph.order)
        if (p.id !== builtIn && !p.sharedSettings && !eligible(snap.items.get(p.id)!)) {
          const state = sourceUpdate(snap, p.id);
          if (state) batch.metadata.set(p.id, state);
        }
    } catch (e) {
      batch.errors.set(id, reason(e));
    }
  }
  for (const plan of batch.plans)
    if (plan.ops.skipped.size)
      batch.errors.set(
        plan.item.p.id,
        [...plan.ops.skipped].map(([key, message]) => key + " · " + message).join(" "),
      );
  return batch;
}

function restorePlan(snap: Snapshot, item: Local): Plan {
  const { p } = item;
  writable(p);
  check(checkpoint(item.state), "No complete recovery point for " + p.name);
  const profiles = new Map<string, Profile>();
  const defs = new Map<string, Definition>();
  for (const [id, node] of snap.items) {
    const previous = checkpoint(node.state);
    const conf: Config = previous
      ? { id: node.p.config.id, sources: previous.sources, exclude: previous.exclude }
      : node.p.config;
    profiles.set(id, { ...node.p, config: conf });
    if (previous)
      defs.set(id, {
        ...previous,
        exclude: {
          ...previous.exclude,
          extensions: previous.exclude.extensions.filter((k) => !snap.globalExtensions.has(k)),
        },
        own: regroup(previous.own, snap.catalog.rules),
      });
    else if (id === builtIn || node.p.sharedSettings) defs.set(id, definition(conf, node.raw));
  }
  const own = defs.get(p.id)!;
  const graph = trace({ ...snap.catalog, profiles }, profiles.get(p.id)!, snap.bindings);
  checkSourceFiles(graph, snap);
  const globalIssue = snap.items.get(builtIn)!.extensionIssue;
  for (const profile of graph.order) {
    const def = defs.get(profile.id);
    check(def, "Missing recovery point for " + profile.name);
    check(
      !globalIssue || !requiresGlobalInventory(snap, profile),
      "Cannot verify global extensions. " + globalIssue,
    );
  }
  const from = combine(graph, defs, undefined, snap.globalExtensions);
  const final: Units = new Map(from.values);
  for (const key of excluded(own.exclude)) remove(final, key);
  for (const [key, value] of own.own)
    if (!snap.globalExtensions.has(key)) overlay(final, key, value);
  const global = snap.items.get(builtIn)!.installed;
  for (const key of final.keys()) {
    if (setting(key))
      check(
        managed(pathOf(key), snap.catalog.shared),
        "Cannot restore a shared or reserved setting.",
      );
    else check(!global.get(key)?.protected, "Cannot restore a protected extension.");
  }
  const issue = extensionProblem(graph, snap);
  if (issue || !item.state!.tracksExtensions) {
    check(
      !item.state!.tracksExtensions ||
        (p.sharedExtensions &&
          !own.sources.some((s) => s.extensions) &&
          !differences(item.state!.result, digests(item.raw)).some((k) => !setting(k))),
      issue,
    );
    for (const key of final.keys()) if (!setting(key)) final.delete(key);
    for (const [key, value] of item.raw) if (!setting(key)) final.set(key, value);
  }
  const ops = operations(item.installed, global, item.raw, final);
  check(!ops.skipped.size, [...ops.skipped].map(([id, msg]) => id + " · " + msg).join(" "));
  check(!ops.actions.length || snap.env.run, "The local CLI is required to restore this profile.");
  const result = digests(final);
  const notes = ["Restore sources and exclusions from the last confirmed definition."];
  if (item.state!.sourceOnly)
    notes.push(
      "Only the definition was recorded. Restoring can apply inherited content for the first time.",
    );
  if (differences(result, item.state!.result).some((key) => !snap.globalExtensions.has(key)))
    notes.push(
      "Recalculation differs from the previous result. Check the latest confirmed sources and current global rules.",
    );
  const rows = differences(digests(item.raw), result).map((key): Decision => ({
    key,
    local: item.raw.get(key),
    upstream: final.get(key),
    provider: from.by.get(key),
    localChange: true,
    sourceChange: false,
    choice: "inherit",
    group: "review",
    signature: "",
  }));
  return {
    item,
    graph,
    rows,
    final,
    state: {
      definition: own,
      globalExtensions: [...snap.globalExtensions].sort(),
      content: settingContent(final),
      tracksExtensions: item.state!.tracksExtensions && !issue,
      installed: item.state!.installed,
      upstream: digests(from.values),
      result,
      observed: observed(graph, snap),
      pending: [],
      sourceOnly: false,
    },
    ops,
    restore: true,
    notes,
  };
}
