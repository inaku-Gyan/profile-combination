import { type Expansion, type Probes } from "./requirements.js";
import { check, reason, type Config } from "./config.js";
import { operations, type Installed, type Operations } from "./extensions.js";
import {
  fingerprint,
  layers,
  setting,
  trace,
  type Conflict,
  type Graph,
  type Resource,
  type Units,
} from "./graph.js";
import { filtered } from "./ignore.js";
import {
  compare,
  definition,
  type Decision,
  type Definition,
  type Direction,
  type Selection,
} from "./merge.js";
import { builtIn, writable, scope } from "./profiles.js";
import { stamp, eligible, type Local, type Snapshot } from "./snapshot.js";
import { stateVersion, type State } from "./state.js";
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
  expansion?: Expansion;
  notes: string[];
  newIgnores: string[];
}
export type Target = { id: string; resource: Resource };
export interface Batch {
  target?: Target;
  planId?: string;
  mode: Direction;
  force: boolean;
  plans: Plan[];
  errors: Map<string, string>;
  conflicts: Conflict[];
  pending: number;
  warnings: string[];
  invalidDependencies: Map<string, Map<string, string>>;
}
export interface Request {
  target?: Target | undefined;
  mode?: Direction;
  probes?: Probes;
  force?: boolean;
  decisions?: Map<string, Map<string, Selection>>;
  ignores?: ReadonlyMap<string, ReadonlySet<string>>;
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
  const enabled = scope(p);
  if (!enabled.settings && !enabled.extensions)
    notes.push("No resources selected. Current settings and extensions are unchanged.");
  const newIgnores = batch.mode === "import" ? [...(request.ignores?.get(p.id) ?? [])] : [];
  let item = original;
  if (newIgnores.length) {
    const ignore = new Set([...item.ignore, ...newIgnores]);
    item = { ...item, ignore, raw: filtered(item.raw, ignore) };
    snap = { ...snap, items: new Map(snap.items).set(p.id, item) };
  }
  const { rows, config, final, state, actual, current, def, expanded, initial } = compare(
    snap,
    graph,
    defs,
    batch.mode,
    batch.force,
    request.decisions?.get(p.id),
    request.probes,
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
  const global = snap.items.get(builtIn)!.installed;
  const unreadable =
    graph.resource !== "settings" && enabled.extensions
      ? [
          p,
          ...layers(graph, "extensions").filter((node) => node.config.root || node.sharedSettings),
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
    if (batch.mode === "import") batch.errors.set(p.id, msg);
    else ops.skipped.set("extensions.json", msg);
  }
  const contradictions = new Map([...initial.contradictions, ...expanded.contradictions]);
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
  for (const row of rows) {
    if (!row.choice && !row.waitingFor) batch.pending++;
    if (row.conflict) batch.conflicts.push({ path: row.conflict, key: row.key });
    if (row.protectedChild)
      notes.push(showKey(row.key) + " would replace ignored " + row.protectedChild + ".");
  }
  return {
    item,
    graph,
    rows,
    actual,
    final,
    state,
    config,
    ops,
    notes,
    newIgnores,
    expansion: expanded,
  };
}

export function preview(snap: Snapshot, request: Request = {}): Batch {
  return buildBatch(snap, request);
}

// A single damaged field may be compared offline for a state-only repair.
// Never return an executable batch with that exception to Apply or Import.
export function compareForRebuild(snap: Snapshot, single?: string) {
  const { plans, errors } = buildBatch(snap, {}, single);
  return { plans, errors };
}

function buildBatch(snap: Snapshot, request: Request, repairId?: string): Batch {
  const batch: Batch = {
    mode: request.mode ?? "apply",
    force: request.mode === "import" && !!request.force,
    plans: [],
    errors: new Map(),
    conflicts: [],
    pending: 0,
    warnings: [],
    invalidDependencies: new Map(),
  };
  check(batch.mode === "apply" || batch.mode === "import", "Unknown operation.");
  if (batch.force)
    batch.warnings.push(
      "Forced import uses current values across all managed targets. Older inherited values may become local overrides.",
    );
  const defs = new Map<string, Definition>();
  if (request.target) {
    const { id, resource } = request.target;
    batch.target = request.target;
    try {
      const item = snap.items.get(id);
      check(
        !batch.force && item && eligible(item) && scope(item.p)[resource],
        "Select a managed target and save its resource rules first.",
      );
      check(
        resource === "settings" || batch.mode === "apply",
        "Only settings can be imported separately.",
      );
      const graph = trace(snap.catalog, item.p, snap.bindings, resource);
      for (const profile of new Set([snap.items.get(builtIn)!.p, ...graph.order])) {
        const local = snap.items.get(profile.id)!;
        const issues = [
          ...profile.problems,
          ...local.issues.filter((i) => i.name.endsWith(resource)).map((i) => i.message),
          local.stateIssue?.kind !== "legacy" && local.stateIssue?.message,
          profile.id === builtIn && resource === "extensions" && local.extensionIssue,
        ].filter(Boolean);
        check(!issues.length, profile.name + " · " + issues.join(" "));
        // An upstream target contributes its saved rules, never a pending local import.
        if (profile.id !== id) {
          const saved = definition(snap, local);
          if (resource === "extensions" && profile.sharedExtensions) {
            saved.own = new Map([...local.raw].filter(([key]) => !setting(key)));
            saved.remove = new Set();
          }
          defs.set(profile.id, saved);
        }
      }
      batch.plans.push(build(snap, graph, defs, request, batch));
    } catch (e) {
      batch.errors.set(id, reason(e));
    }
    return batch;
  }
  const graphs: Graph[] = [];
  for (const [id, item] of snap.items) {
    const { p, stateIssue } = item;
    const legacy = stateIssue?.kind === "legacy";
    if (legacy && (eligible(item) || (p.config.root && batch.mode === "apply"))) {
      const action = p.config.root
        ? "Apply will clear the former target’s state."
        : batch.mode === "import"
          ? "Review as a first import. Current values may become personal overrides."
          : `Apply writes v${stateVersion} only after this profile succeeds.`;
      batch.warnings.push(`${p.name} · Older sync state v${stateIssue.version}. ${action}`);
    }
    const problems = [
      ...p.problems,
      !legacy && !(id === repairId && stateIssue?.kind === "corrupt") && stateIssue?.message,
      ...item.issues.map((i) => i.message),
      id === builtIn && item.extensionIssue,
    ].filter(Boolean);
    if (problems.length) batch.errors.set(id, problems.join(" "));
    if (!eligible(item)) {
      defs.set(id, definition(snap, item));
      if (!(p.config.root && (item.state || legacy) && batch.mode === "apply")) continue;
    }
    if (batch.errors.has(id)) continue;
    try {
      graphs.push(trace(snap.catalog, p, snap.bindings));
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
    batch.target && new Set([builtIn, ...(batch.plans[0]?.graph.order.map((p) => p.id) ?? [])]);
  return fingerprint({
    target: batch.target,
    user: snap.env.user,
    extensions: snap.env.extensions,
    bindings: snap.bindings,
    inputs: [...snap.items]
      .filter(([id]) => !included || included.has(id))
      .map(([id, item]) => [id, stamp(item, batch.target?.resource)]),
    errors: [...batch.errors],
    profiles: batch.plans.map((p) => ({
      id: p.item.p.id,
      final: [...p.final],
      baseline: p.state,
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

// Shared by the webview and request files. Do not serialize settings values,
// raw manifests, filesystem locations, bindings or the baseline.
export function describe(plan: Plan, global: ReadonlySet<string>) {
  const scopeEnabled = scope(plan.item.p);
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
      replacesLocal: r.localChange || (!plan.item.state?.tracksSettings && r.local !== undefined),
    }));
  function profileName(id?: string) {
    return plan.graph.order.find((n) => n.id === id)?.name ?? profile;
  }
  const installed = plan.item.installed;
  const extensions = [...new Set([...installed.keys(), ...plan.ops.missing])]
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
        replacesLocal:
          action !== "keep" &&
          (!!row?.localChange || (!plan.item.state?.tracksExtensions && !!ext)),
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
