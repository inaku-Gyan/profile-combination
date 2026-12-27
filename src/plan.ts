import { check, reason, type Config } from "./config.js";
import { operations, type Operations } from "./extensions.js";
import { setting, trace, type Conflict, type Graph, type Units } from "./graph.js";
import { filtered } from "./ignore.js";
import {
  compare,
  definition,
  type Decision,
  type Definition,
  type Direction,
  type Selection,
} from "./merge.js";
import { builtIn, role, writable } from "./profiles.js";
import { eligible, type Local, type Snapshot } from "./snapshot.js";
import type { State } from "./state.js";
import { asList, showKey } from "./units.js";

export interface Plan {
  item: Local;
  graph: Graph;
  rows: Decision[];
  actual: Units;
  final: Units;
  config: Config;
  state: State | undefined;
  ops: Operations;
  notes: string[];
  newIgnores: string[];
}
export interface Batch {
  mode: Direction;
  force: boolean;
  plans: Plan[];
  errors: Map<string, string>;
  conflicts: Conflict[];
  pending: number;
  warnings: string[];
}
export interface Request {
  mode?: Direction;
  force?: boolean;
  decisions?: Map<string, Map<string, Selection>>;
  ignores?: ReadonlyMap<string, ReadonlySet<string>>;
}

function emptyOps(): Operations {
  return { actions: [], skipped: new Map(), missing: [] };
}

function build(
  snap: Snapshot,
  graph: Graph,
  defs: Map<string, Definition>,
  request: Request,
  batch: Batch,
): Plan {
  const p = graph.root;
  writable(p);
  const original = snap.items.get(p.id)!;
  const notes = [...original.skipped];
  if (p.config.root) {
    notes.push("Switch to a read-only root. Clear the previous comparison baseline only.");
    return {
      item: original,
      graph,
      rows: [],
      config: p.config,
      actual: original.raw,
      final: original.raw,
      state: undefined,
      ops: emptyOps(),
      notes,
      newIgnores: [],
    };
  }
  if (p.sharedExtensions) notes.push("Extensions are shared with Default and remain unchanged.");
  const newIgnores = [...(request.ignores?.get(p.id) ?? [])];
  let item = original;
  if (newIgnores.length) {
    const ignore = new Set([...item.ignore, ...newIgnores]);
    item = { ...item, ignore, raw: filtered(item.raw, ignore) };
    snap = { ...snap, items: new Map(snap.items).set(p.id, item) };
  }
  const { rows, config, final, state, actual, current, def } = compare(
    snap,
    graph,
    defs,
    batch.mode,
    batch.force,
    request.decisions?.get(p.id),
  );
  if (newIgnores.length) {
    const additions = asList(newIgnores);
    config.settings.ignore = [...config.settings.ignore, ...additions.settings];
    config.extensions = {
      ...config.extensions,
      ignore: [...config.extensions.ignore, ...additions.extensions],
    };
  }
  defs.set(p.id, def);
  const ops =
    batch.mode === "apply"
      ? operations(item.installed, snap.items.get(builtIn)!.installed, current, final)
      : emptyOps();
  for (const op of ops.actions) {
    const id = op.id;
    const inherited = item.state?.actual[id] && item.state.upstream[id] && !item.state.own[id];
    if (!inherited && !config.extensions.remove.includes(id)) {
      if (!def.pending.has(id))
        ops.skipped.set(id, "Removal requires explicit authorization in extensions.remove.");
    } else if (!snap.env.run) ops.skipped.set(id, "Local desktop CLI unavailable.");
  }
  for (const id of ops.missing) notes.push("Install manually · " + id);
  for (const [id, msg] of ops.skipped) notes.push(id + " · " + msg);
  for (const row of rows) {
    if (!row.choice && !row.waitingFor) batch.pending++;
    if (row.conflict) batch.conflicts.push({ path: row.conflict, key: row.key });
    if (row.protectedChild)
      notes.push(showKey(row.key) + " would replace ignored " + row.protectedChild + ".");
  }
  return { item, graph, rows, actual, final, state, config, ops, notes, newIgnores };
}

export function preview(snap: Snapshot, request: Request = {}): Batch {
  const batch: Batch = {
    mode: request.mode ?? "apply",
    force: request.force ?? false,
    plans: [],
    errors: new Map(),
    conflicts: [],
    pending: 0,
    warnings: [],
  };
  check(batch.mode === "apply" || batch.mode === "import", "Unknown operation.");
  if (batch.force)
    batch.warnings.push(
      batch.mode === "import"
        ? "Forced import uses current values across all managed targets. Older inherited values may become local overrides."
        : "Forced apply replaces unimported changes across all managed targets.",
    );
  const defs = new Map<string, Definition>();
  const graphs: Graph[] = [];
  for (const [id, item] of snap.items) {
    const { p } = item;
    const problems = [
      ...p.problems,
      ...item.issues.map((i) => i.message),
      item.extensionIssue,
    ].filter(Boolean);
    if (problems.length) batch.errors.set(id, problems.join(" "));
    if (!eligible(item)) {
      defs.set(id, definition(snap, item));
      if (!(p.config.root && item.state && batch.mode === "apply")) continue;
    }
    if (batch.errors.has(id)) continue;
    try {
      const graph = trace(snap.catalog, p, snap.bindings);
      if (
        graph.order.some((n) => role(n) === "shared" && (n.id === builtIn || n.sharedSettings)) &&
        item.state &&
        snap.items.get(builtIn)!.p.text === undefined &&
        Object.keys(item.state.upstream).some(setting)
      )
        throw new Error("Missing settings file for Default.");
      graphs.push(graph);
    } catch (error) {
      batch.errors.set(id, reason(error));
    }
  }
  for (const graph of graphs.sort((a, b) => a.order.length - b.order.length)) {
    const id = graph.root.id;
    try {
      check(!graph.order.some((p) => batch.errors.has(p.id)), "A required profile is unavailable.");
      const plan = build(snap, graph, defs, request, batch);
      batch.plans.push(plan);
      if (plan.ops.skipped.size)
        batch.errors.set(id, [...plan.ops.skipped].map(([k, msg]) => k + " · " + msg).join(" "));
    } catch (error) {
      batch.errors.set(id, reason(error));
    }
  }
  return batch;
}
