import type { SettingsReview } from "./profileSettings.js";
import { extensionSources, providedExtensions } from "./profileExtensions.js";
import { sharedIgnore } from "./ignore.js";
import { inheritance } from "./inheritance.js";
import { setting, fingerprint } from "./graph.js";
import { reader } from "./merge.js";
import { describe, groupedProblems, type Batch } from "./plan.js";
import { builtIn, profileIconId, role, scope } from "./profiles.js";
import { eligible, type Snapshot } from "./snapshot.js";
import type { RebuildStatus } from "./rebuild.js";
import { showKey } from "./units.js";
import type { Initialization, Result } from "./apply.js";

export function display(
  snap: Snapshot,
  batch: Batch,
  results: Result[],
  invalidated: boolean,
  missing = new Map<string, string[]>(),
  checks = new Map<string, RebuildStatus>(),
  initial?: Initialization,
  settingsReview?: SettingsReview,
) {
  const name = (id: string) => snap.items.get(id)?.p.name ?? id;
  const affected = new Set(batch.conflicts.flatMap((c) => c.path));
  const ready = batch.plans.filter(
    (p) => !p.ops.skipped.size && (batch.planId || !p.ops.missing.length),
  );
  return {
    settingsReview,
    initial: initial
      ? { id: initial.id, include: initial.include, definition: initial.definition }
      : undefined,
    ready: ready.length,
    prepared: !!batch.planId,
    mode: batch.mode,
    tree: inheritance(snap.catalog, snap.bindings),
    globalIgnore: snap.catalog.globalIgnore,
    mergeRules: snap.catalog.rules,
    globalExtensions: [...snap.globalExtensions].sort(),
    provided: providedExtensions(snap),
    unmanaged: Array.from(snap.catalog.unmanaged?.values() ?? [], (p) => ({
      id: p.id,
      name: p.name,
      icon: profileIconId(p),
      shared: p.sharedSettings,
      sharedExtensions: p.sharedExtensions,
      problems: p.problems,
    })),
    profiles: [...snap.items.values()].map((item) => {
      const { p, state } = item;
      const inventory = extensionSources(snap, item);
      const roleName = role(p);
      const enabled = scope(p);
      const plan = batch.plans.find((q) => q.item.p.id === p.id);
      const local = [...item.installed.values()]
        .filter(
          (e) =>
            !e.protected &&
            !snap.globalExtensions.has(e.id) &&
            !item.ignore.has(e.id) &&
            (e.origin === "manual" ||
              (roleName === "target" && !enabled.extensions && !p.sharedExtensions)),
        )
        .map((e) => e.id);
      const owned: string[] = [],
        inherited: string[] = [];
      for (const key of item.raw.keys()) {
        if (setting(key)) continue;
        if (
          roleName === "target" &&
          !p.sharedExtensions &&
          inventory.sources[key] &&
          !p.config.extensions.install.includes(key)
        )
          inherited.push(key);
        else owned.push(key);
      }
      return {
        id: p.id,
        name: p.name,
        icon: profileIconId(p),
        builtin: p.id === builtIn,
        shared: p.sharedSettings,
        sharedExtensions: p.sharedExtensions,
        problems: p.problems,
        stateIssue: item.stateIssue,
        rebuild: checks.get(p.id),
        config: p.config,
        sharedIgnore: sharedIgnore(snap.catalog, p),
        ignoredInstalled: [...item.installed.keys()].filter(
          (k) => item.ignore.has(k) && !snap.globalExtensions.has(k),
        ),
        missing: missing.get(p.id) ?? [],
        scope: enabled,
        explicit: scope({ ...p, config: { ...p.config, sources: [] } }),
        local,
        issues: plan ? groupedProblems(plan.ops.skipped) : [],
        eligible: eligible(item),
        affected: affected.has(p.id),
        role: roleName,
        clearing:
          p.config.root &&
          (!!state || item.stateIssue?.kind === "legacy") &&
          batch.mode === "apply",
        blocked: batch.errors.get(p.id),
        extensionIssue: item.extensionIssue,
        ruleIssues: item.issues.map((i) => i.message),
        inventory,
        owned,
        inherited,
      };
    }),
    force: batch.force,
    warnings: batch.warnings,
    pending: batch.pending,
    invalidated,
    canApply:
      !invalidated &&
      !batch.pending &&
      !batch.errors.size &&
      ready.length > 0 &&
      (batch.planId !== undefined ||
        !batch.plans.some((p) => !p.ops.skipped.size && p.ops.missing.length)),
    errors: [...batch.errors].map(([id, message]) => ({ id, name: name(id), message })),
    results,
    conflicts: batch.conflicts.map((c) => ({ path: c.path.map(name), key: showKey(c.key) })),
    plans: batch.plans.map((plan) => {
      const result = reader(plan.final);
      return {
        id: plan.item.p.id,
        name: plan.item.p.name,
        notes: plan.notes,
        summary: describe(plan, snap.globalExtensions),
        newIgnores: plan.newIgnores.map((key) => ({ key, label: showKey(key) })),
        clearing: !plan.state,
        baseline:
          plan.state &&
          (!plan.item.state || fingerprint(plan.state) !== fingerprint(plan.item.state)),
        missing: plan.ops.missing,
        pendingRemovals: plan.ops.pendingRemovals ?? [],
        removed: plan.ops.actions.map((op) => op.id),
        chain: plan.graph.order.map((p) => ({
          name: p.name,
          sources: plan.graph.parents.get(p.id)!.map((e) => e.profile.name),
        })),
        rows: plan.rows.map((r) => ({
          ...r,
          result: result(r.key),
          label: showKey(r.key),
          conflict: r.conflict?.map(name),
          waitingFor: r.waitingFor ? name(r.waitingFor) : undefined,
          provider: r.provider ? name(r.provider) : undefined,
          skip: plan.ops.skipped.get(r.key),
        })),
      };
    }),
  };
}
export type View = ReturnType<typeof display>;

export function confirmation(batch: Batch, view: View) {
  return [
    (batch.mode === "apply" ? "Apply definitions to " : "Import current settings from ") +
      batch.plans
        .filter((p) => !p.ops.skipped.size)
        .map((p) => p.item.p.name)
        .join(", "),
    ...batch.warnings,
    ...view.plans.flatMap((p) =>
      p.summary.skips.length
        ? ["Skipped · " + p.name]
        : [
            ...(p.missing.length ? ["Install in " + p.name + " · " + p.missing.join(", ")] : []),
            ...(batch.mode === "apply" && p.summary.settings.length
              ? [
                  p.name +
                    " · " +
                    p.summary.settings.length +
                    " setting changes, " +
                    p.summary.settings.filter((s) => s.action === "remove").length +
                    " removals.",
                ]
              : []),
            ...(p.clearing ? ["Clear the comparison baseline in " + p.name] : []),
            ...(p.newIgnores.length
              ? ["Ignore in " + p.name + " · " + p.newIgnores.map((i) => i.label).join(", ")]
              : []),
            ...(p.removed.length ? ["Uninstall in " + p.name + " · " + p.removed.join(", ")] : []),
          ],
    ),
    "The comparison baseline may include readable settings and sync across devices. Changes cannot be undone from the baseline.",
  ].join("\n");
}
