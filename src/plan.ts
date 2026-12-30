import { type Expansion, type Probes } from "./requirements.js";
import { check, reason, type Config } from "./config.js";
import { operations, type Installed, type Operations } from "./extensions.js";
import {
  bindingKey,
  fingerprint,
  layers,
  trace,
  type Graph,
  type Resource,
  type Units,
} from "./graph.js";
import { compare, definition, type Decision, type Definition, type Direction } from "./merge.js";
import { builtIn, writable, scope, role, candidates } from "./profiles.js";
import { stamp, eligible, type Local, type Snapshot } from "./snapshot.js";
export interface Plan {
  item: Local;
  graph: Graph;
  rows: Decision[];
  actual: Units;
  final: Units;
  config: Config;
  ops: Operations;
  expansion: Expansion;
  extensionsUnavailable: boolean;
  notes: string[];
}
export type Target = { id: string; resource: Resource; downstream?: boolean };
export interface Batch {
  target?: Target;
  planId?: string;
  mode: Direction;
  plans: Plan[];
  errors: Map<string, string>;
  warnings: string[];
  invalidDependencies: Map<string, Map<string, string>>;
}
export interface Request {
  target?: Target | undefined;
  mode?: Direction;
  probes?: Probes;
}

function emptyOps(): Operations {
  return { actions: [], skipped: new Map(), missing: [], removals: [] };
}

export function groupedProblems(problems: Map<string, string>) {
  const groups = new Map<string, string[]>();
  for (const [id, reason] of problems) {
    const ids = groups.get(reason) ?? [];
    ids.push(id);
    groups.set(reason, ids);
  }
  return [...groups].map(([reason, ids]) => ({ reason, ids }));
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
  const item = snap.items.get(p.id)!;
  const notes = [...item.skipped];
  const enabled = scope(p);
  const { rows, config, final, actual, current, def, expanded } = compare(
    snap,
    graph,
    defs,
    batch.mode,
    request.probes,
  );
  defs.set(p.id, def);
  const global = snap.items.get(builtIn)!.installed;
  const unreadable =
    graph.resource !== "settings" && enabled.extensions
      ? [
          p,
          ...layers(graph, "extensions").filter((node) => node.config.root || node.id === builtIn),
        ].find((node) => snap.items.get(node.id)?.extensionIssue)
      : undefined;
  // An unreadable manifest is not evidence of an empty installation.
  const ops =
    batch.mode === "apply" && !unreadable && graph.resource !== "settings"
      ? operations(item.installed, global, current, final, expanded.installs)
      : emptyOps();
  if (unreadable) {
    const issue = snap.items.get(unreadable.id)!.extensionIssue;
    const msg = unreadable.id === p.id ? issue : unreadable.name + " · " + issue;
    ops.skipped.set("extensions.json", msg);
  }
  const contradictions = expanded.contradictions;
  if (contradictions.size) {
    batch.invalidDependencies.set(p.id, contradictions);
    batch.errors.set(p.id, [...contradictions.values()].join(" "));
  }
  if (batch.mode === "apply") for (const [id, msg] of expanded.problems) ops.skipped.set(id, msg);
  if (!snap.env.run)
    for (const id of [...ops.removals, ...ops.missing])
      if (!ops.skipped.has(id)) ops.skipped.set(id, "Local desktop CLI unavailable.");
  for (const { reason, ids } of groupedProblems(ops.skipped))
    notes.push(reason + " Affected: " + ids.join(", "));
  return {
    item,
    graph,
    rows,
    actual,
    final,
    config,
    ops,
    notes,
    expansion: expanded,
    extensionsUnavailable: !!unreadable,
  };
}

// A saved edge participates only in the selected resource. Include broken
// references to a bound source so they fail preflight instead of disappearing.
export function downstreamIndex(snap: Snapshot, resource: Resource) {
  const children = new Map<string, Set<string>>();
  for (const { p } of snap.items.values()) {
    for (const ref of p.config.sources) {
      if (!ref[resource]) continue;
      const saved = snap.bindings[bindingKey(p.id, ref)];
      const parents = candidates(snap.catalog, ref).map((parent) => parent.id);
      if (saved) parents.push(saved);
      for (const parent of parents) {
        const ids = children.get(parent) ?? new Set<string>();
        ids.add(p.id);
        children.set(parent, ids);
      }
    }
  }
  return children;
}

export function targetIds(
  snap: Snapshot,
  target: Target,
  index?: ReturnType<typeof downstreamIndex>,
) {
  const { id, resource, downstream } = target;
  const start = snap.items.get(id);
  check(
    start && (eligible(start) || role(start.p) === "root" || id === builtIn),
    "Select a managed profile.",
  );
  const selected = new Set<string>([id]);
  if (downstream) {
    const children = index ?? downstreamIndex(snap, resource);
    for (const parent of selected)
      for (const child of children.get(parent) ?? []) selected.add(child);
  }
  if (!eligible(start) || !scope(start.p)[resource]) {
    check(downstream, "Select a managed target and save its resource rules first.");
    selected.delete(id);
  }
  return selected;
}

export function hasChanges(plan: Plan) {
  return (
    !plan.ops.skipped.size &&
    (!!plan.ops.missing.length ||
      !!plan.ops.removals.length ||
      plan.rows.some((row) => row.key.startsWith("[") && row.group !== "unchanged"))
  );
}

export function preview(snap: Snapshot, request: Request = {}): Batch {
  const batch: Batch = {
    mode: request.mode ?? "apply",
    plans: [],
    errors: new Map(),
    warnings: [],
    invalidDependencies: new Map(),
  };
  check(batch.mode === "apply" || batch.mode === "import", "Unknown operation.");
  const target = request.target;
  check(
    batch.mode === "apply" || (target?.resource === "settings" && !target.downstream),
    "Import is limited to one profile’s settings.",
  );
  const defs = new Map<string, Definition>();
  const graphs: Graph[] = [];
  if (target) batch.target = target;
  // A full offline pass is used for validation and the management overview.
  // All writes from the panel have an explicit resource and starting profile.
  let ids: Iterable<string> = snap.items.keys();
  if (target) {
    try {
      ids = targetIds(snap, target);
    } catch (error) {
      batch.errors.set(target.id, reason(error));
      return batch;
    }
  }
  for (const id of ids) {
    const item = snap.items.get(id)!;
    const p = item.p;
    try {
      if (!target && !eligible(item)) {
        defs.set(id, definition(snap, item));
        if (p.problems.length) batch.errors.set(id, p.problems.join(" "));
        if (id === builtIn && item.extensionIssue) batch.errors.set(id, item.extensionIssue);
        continue;
      }
      check(eligible(item) && (!target || scope(p)[target.resource]), "Invalid profile target.");
      const graph = trace(snap.catalog, p, snap.bindings, target?.resource);
      for (const profile of new Set([snap.items.get(builtIn)!.p, ...graph.order])) {
        const local = snap.items.get(profile.id)!;
        const issues = [
          ...profile.problems,
          ...local.issues
            .filter((i) => !target || i.name.endsWith(target.resource))
            .map((i) => i.message),
          profile.id === builtIn && target?.resource !== "settings" && local.extensionIssue,
        ].filter(Boolean);
        check(!issues.length, profile.name + " · " + issues.join(" "));
        if (profile.id !== id && !defs.has(profile.id))
          defs.set(profile.id, definition(snap, local, target?.resource));
      }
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
    } catch (error) {
      batch.errors.set(id, reason(error));
    }
  }
  return batch;
}

export interface CheckProgress {
  checked: number;
  total: number;
  active: string[];
}

export interface PreviewCheck<T = Batch> {
  signal: AbortSignal;
  progress: (progress: CheckProgress) => void;
  partial?: (draft: T) => void;
}

// Only explicit Apply requests reach the network. Recompute when a new
// manifest reveals further dependencies. Share probe results across targets.
export async function prepare(snap: Snapshot, checkPreview?: PreviewCheck, target?: Target) {
  const signal = checkPreview?.signal;
  signal?.throwIfAborted();
  const probes = new Map<string, Installed | string>();
  let batch = preview(snap, { target });
  let lookup: ReturnType<NonNullable<Snapshot["env"]["probe"]>> | undefined;
  while (!batch.errors.size) {
    const missing = new Set(
      batch.plans
        .filter((p) => !p.ops.skipped.size)
        .flatMap((p) => p.ops.missing.filter((id) => !probes.has(id))),
    );
    if (!missing.size) break;
    // Let the user start reading the local diff before the first lookup.
    if (!probes.size) checkPreview?.partial?.(batch);
    lookup ??= snap.env.probe?.(signal);
    const pending = [...missing];
    const active = new Set<string>();
    const total = probes.size + missing.size;
    function report() {
      checkPreview?.progress({ checked: probes.size, total, active: [...active] });
    }
    async function worker() {
      for (let id = pending.shift(); id; id = pending.shift()) {
        signal?.throwIfAborted();
        active.add(id);
        report();
        try {
          check(lookup, "Marketplace preflight unavailable. Check the desktop CLI.");
          probes.set(id, await lookup(id));
        } catch (e) {
          signal?.throwIfAborted();
          probes.set(id, reason(e));
        }
        signal?.throwIfAborted();
        active.delete(id);
        // A slow sibling should not hold back completed rows or the
        // profiles whose dependency graphs are now fully known.
        if (checkPreview?.partial) {
          batch = preview(snap, { probes, target });
          checkPreview.partial(batch);
        }
        if (!pending.length) report();
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, worker));
    signal?.throwIfAborted();
    if (!checkPreview?.partial) batch = preview(snap, { probes, target });
  }
  // Never attach a planId to a draft that was already sent to the UI.
  return { ...batch, planId: planId(snap, batch) };
}

export function planId(snap: Snapshot, batch: Batch) {
  const included =
    batch.target &&
    new Set([
      builtIn,
      batch.target.id,
      ...batch.plans.flatMap((plan) => plan.graph.order.map((p) => p.id)),
    ]);
  return fingerprint({
    target: batch.target,
    user: snap.env.user,
    // Default's file stamp already covers its explicit sharing list. A newly
    // registered application key can be on that list and still expire the plan.
    applicationSettings:
      batch.target?.resource === "extensions"
        ? undefined
        : [...new Set(snap.env.application)].sort(),
    extensions: snap.env.extensions,
    bindings: snap.bindings,
    inputs: [...snap.items]
      .filter(([id]) => !included || included.has(id))
      .map(([id, item]) => [id, stamp(item, batch.target?.resource)]),
    errors: [...batch.errors],
    profiles: batch.plans.map((p) => ({
      id: p.item.p.id,
      final: [...p.final],
      config: p.config,
      bindings: p.graph.bindings,
      install: p.expansion?.installs,
      remove: p.ops.removals,
      actions: p.ops.actions,
      missing: p.ops.missing,
      skipped: [...p.ops.skipped],
    })),
  });
}

export function extensionOrigin(plan: Plan, id: string, row = plan.rows.find((r) => r.key === id)) {
  const source = plan.config.extensions.install.includes(id)
    ? plan.item.p.name
    : plan.graph.order.find((p) => p.id === row?.provider)?.name;
  return { source, via: plan.expansion?.reasons.get(id) };
}

// Keep file paths and raw manifests out of the webview.
export function describe(plan: Plan, global: ReadonlySet<string>) {
  const scopeEnabled = scope(plan.item.p);
  if (plan.graph.resource)
    scopeEnabled[plan.graph.resource === "settings" ? "extensions" : "settings"] = false;
  const profile = plan.item.p.name;
  const skips = groupedProblems(plan.ops.skipped);
  const settings = plan.rows
    .filter(
      (r) => r.key.startsWith("[") && fingerprint({ v: r.local }) !== fingerprint({ v: r.defined }),
    )
    .map((r) => ({
      path: JSON.parse(r.key) as string[],
      action: r.defined === undefined ? "remove" : r.local === undefined ? "add" : "change",
      source: r.choice === "inherit" ? profileName(r.provider) : profile,
      replacesLocal: r.local !== undefined,
    }));
  function profileName(id?: string) {
    return plan.graph.order.find((n) => n.id === id)?.name ?? profile;
  }
  const installed = plan.item.installed;
  const extensions = (
    plan.graph.resource === "settings"
      ? []
      : [...new Set([...installed.keys(), ...plan.ops.missing])]
  )
    .filter((id) => !global.has(id))
    .map((id) => {
      const ext = installed.get(id);
      const row = plan.rows.find((r) => r.key === id);
      const remove = plan.ops.removals.includes(id);
      const action = remove ? "uninstall" : ext ? "keep" : "install";
      const { source, via } = extensionOrigin(plan, id, row);
      const reason = ext?.protected
        ? "Protected by VS Code or Profile Combination"
        : ext?.origin === "manual"
          ? "Provided locally · unmanaged"
          : !scopeEnabled.extensions
            ? "Extensions are unmanaged"
            : plan.item.ignore.has(id)
              ? "Ignored locally"
              : remove
                ? plan.config.extensions.remove.includes(id)
                  ? "Removed by definition"
                  : "No longer required"
                : (via
                    ?.map(
                      (v) => (v.kind === "dependency" ? "Required by " : "Member of ") + v.parent,
                    )
                    .join(", ") ?? (source ? "Defined in " + source : "Retained"));
      return {
        id,
        action,
        replacesLocal: action === "uninstall",
        reason,
        source,
        via,
        version: ext?.version ?? plan.expansion?.installs.find((e) => e.id === id)?.version,
      };
    });
  return {
    profile,
    scope: scopeEnabled,
    settings,
    extensions,
    skips,
    clearsSettings:
      settings.some((s) => s.action === "remove") &&
      ![...plan.final.keys()].some((k) => k.startsWith("[")),
    clearsExtensions: plan.ops.removals.length > 0 && !plan.expansion?.ids.size,
  };
}
