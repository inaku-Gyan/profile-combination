import { listOf } from "./config.js";
import { overlaps, recordedIgnore, sharedIgnore } from "./ignore.js";
import { fingerprint, setting } from "./graph.js";
import type { Batch, Plan } from "./plan.js";
import { builtIn } from "./profiles.js";
import { eligible, type Local, type Snapshot } from "./snapshot.js";
import type { State } from "./state.js";
import { showKey } from "./units.js";
import type { Result } from "./apply.js";

function definitionChanges(item: Local, state: State, global: Set<string>) {
  const old = item.state?.definition;
  const next = state.definition;
  const scope = recordedIgnore(next);
  const keys = new Set([...(old?.own.keys() ?? []), ...next.own.keys()]);
  const changes = [];
  for (const key of keys) {
    if (global.has(key) || overlaps(scope, key)) continue;
    const before = old?.own.get(key),
      after = next.own.get(key);
    if (
      before !== after &&
      (before === undefined || after === undefined || fingerprint(before) !== fingerprint(after))
    )
      changes.push({ key, label: showKey(key), before, after });
  }
  return {
    initial: !old,
    changes,
    sources:
      old && fingerprint(old.sources) !== fingerprint(next.sources)
        ? { before: old.sources, after: next.sources }
        : undefined,
    ignore:
      old && fingerprint(listOf(old, "ignore")) !== fingerprint(listOf(next, "ignore"))
        ? { before: listOf(old, "ignore"), after: listOf(next, "ignore") }
        : undefined,
    remove:
      old && fingerprint(listOf(old, "remove")) !== fingerprint(listOf(next, "remove"))
        ? { before: listOf(old, "remove"), after: listOf(next, "remove") }
        : undefined,
  };
}
function recoveryProblem({ p, state }: Local) {
  if (p.id === builtIn) return "The built-in Default profile is read-only.";
  if (p.sharedSettings) return "Settings are shared with Default.";
  if (p.problems.length) return p.problems.join(" ");
  if (!state?.definition) return "No complete recovery point.";
  return "";
}

export function display(
  snap: Snapshot,
  batch: Batch,
  restore: Set<string>,
  results: Result[],
  invalidated: boolean,
) {
  const name = (id: string) => snap.items.get(id)?.p.name ?? id;
  const affected = new Set(batch.conflicts.flatMap((c) => c.path));
  return {
    mode: batch.mode,
    globalIgnore: snap.catalog.globalIgnore,
    mergeRules: snap.catalog.rules,
    globalExtensions: [...snap.globalExtensions].sort(),
    profiles: [...snap.items.values()].map((item) => {
      const { p, state } = item;
      const issue = recoveryProblem(item);
      const owned: string[] = [],
        inherited: string[] = [];
      for (const key of item.raw.keys()) {
        if (setting(key)) continue;
        if (state?.result[key] && !state.definition.own.has(key)) inherited.push(key);
        else owned.push(key);
      }
      return {
        id: p.id,
        name: p.name,
        builtin: p.id === builtIn,
        shared: p.sharedSettings,
        sharedExtensions: p.sharedExtensions,
        problems: p.problems,
        config: p.config,
        sharedIgnore: sharedIgnore(snap.catalog, p),
        ignoredInstalled: [...item.installed.keys()].filter(
          (k) => item.ignore.has(k) && !snap.globalExtensions.has(k),
        ),
        eligible: eligible(item),
        affected: affected.has(p.id),
        restorable: !issue,
        restoreProblem: issue,
        sourceOnly: !!state?.sourceOnly,
        restore: restore.has(p.id),
        blocked: batch.errors.get(p.id),
        extensionIssue: item.extensionIssue,
        ruleIssues: item.issues.map((i) => i.message),
        owned,
        inherited,
      };
    }),
    metadata: [...batch.metadata].map(([id, state]) => ({
      name: name(id),
      ...definitionChanges(snap.items.get(id)!, state, snap.globalExtensions),
    })),
    pending: batch.pending,
    invalidated,
    canApply: !invalidated && !batch.pending && !batch.errors.size && batch.plans.length > 0,
    errors: [...batch.errors].map(([id, message]) => ({ id, name: name(id), message })),
    results,
    conflicts: batch.conflicts.map((c) => ({ path: c.path.map(name), key: showKey(c.key) })),
    plans: batch.plans.map((plan) => ({
      id: plan.item.p.id,
      name: plan.item.p.name,
      notes: plan.notes,
      newIgnores: plan.newIgnores.map((key) => ({ key, label: showKey(key) })),
      restore: plan.restore,
      chain: plan.graph.order.map((p) => ({
        name: p.name,
        sources: plan.graph.parents.get(p.id)!.map((e) => e.profile.name),
      })),
      config: plan.restore
        ? {
            current: {
              sources: plan.item.p.config.sources,
              remove: listOf(plan.item.p.config, "remove"),
            },
            restored: {
              sources: plan.state.definition.sources,
              remove: listOf(plan.state.definition, "remove"),
            },
          }
        : undefined,
      rows: plan.rows.map((r) => ({
        ...r,
        label: showKey(r.key),
        conflict: r.conflict?.map(name),
        waitingFor: r.waitingFor ? name(r.waitingFor) : undefined,
        provider: r.provider ? name(r.provider) : undefined,
        skip: plan.ops.skipped.get(r.key),
      })),
    })),
  };
}
export type View = ReturnType<typeof display>;

function restoreCounts(plan: Plan) {
  const settings = plan.rows.filter((r) => setting(r.key));
  const replaced = settings.filter((r) => r.upstream !== undefined && r.local !== undefined).length;
  const removed = settings.filter((r) => r.upstream === undefined).length;
  const added = settings.length - removed - replaced;
  const installs = plan.ops.actions.filter((op) => op.install).length;
  const counts = [
    plan.item.p.name,
    "Settings · " + added + " added, " + replaced + " overwritten, " + removed + " removed",
    "Extensions · " + installs + " installed, " + (plan.ops.actions.length - installs) + " removed",
  ];
  if (plan.item.state?.sourceOnly)
    counts.push(
      "Only the definition was recorded. This can apply inherited content for the first time.",
    );
  return counts.join("\n");
}
export function confirmation(batch: Batch, view: View) {
  const recovery = batch.mode === "restore";
  const summary = recovery
    ? batch.plans.map(restoreCounts).join("\n\n")
    : "Sync all configured profiles · " +
      batch.plans.map((p) => p.item.p.name).join(", ") +
      (view.metadata.length
        ? "\nUpdate source recovery points and comparison data · " +
          view.metadata.map((m) => m.name).join(", ")
        : "");
  return (
    summary +
    view.plans
      .filter((p) => p.newIgnores.length)
      .map((p) => "\nIgnore in " + p.name + " · " + p.newIgnores.map((i) => i.label).join(", "))
      .join("") +
    "\n\nRecovery data is readable Base64 and may sync with your settings. Completed changes cannot be rolled back automatically."
  );
}
