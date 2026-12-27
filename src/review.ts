import { sharedIgnore } from "./ignore.js";
import { inheritance } from "./inheritance.js";
import { setting, fingerprint } from "./graph.js";
import { reader } from "./merge.js";
import type { Batch } from "./plan.js";
import { builtIn, profileIconId, role } from "./profiles.js";
import { eligible, type Snapshot } from "./snapshot.js";
import { showKey } from "./units.js";
import type { Result } from "./apply.js";

export function display(
  snap: Snapshot,
  batch: Batch,
  results: Result[],
  invalidated: boolean,
  missing = new Map<string, string[]>(),
) {
  const name = (id: string) => snap.items.get(id)?.p.name ?? id;
  const affected = new Set(batch.conflicts.flatMap((c) => c.path));
  return {
    mode: batch.mode,
    tree: inheritance(snap.catalog, snap.bindings),
    globalIgnore: snap.catalog.globalIgnore,
    mergeRules: snap.catalog.rules,
    globalExtensions: [...snap.globalExtensions].sort(),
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
      const roleName = role(p);
      const owned: string[] = [],
        inherited: string[] = [];
      for (const key of item.raw.keys()) {
        if (setting(key)) continue;
        if (
          roleName === "target" &&
          !p.sharedExtensions &&
          state?.actual[key] &&
          state.upstream[key] &&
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
        config: p.config,
        sharedIgnore: sharedIgnore(snap.catalog, p),
        ignoredInstalled: [...item.installed.keys()].filter(
          (k) => item.ignore.has(k) && !snap.globalExtensions.has(k),
        ),
        missing: missing.get(p.id) ?? [],
        eligible: eligible(item),
        affected: affected.has(p.id),
        role: roleName,
        clearing: p.config.root && !!state && batch.mode === "apply",
        blocked: batch.errors.get(p.id),
        extensionIssue: item.extensionIssue,
        ruleIssues: item.issues.map((i) => i.message),
        owned,
        inherited,
      };
    }),
    force: batch.force,
    warnings: batch.warnings,
    pending: batch.pending,
    invalidated,
    canApply: !invalidated && !batch.pending && !batch.errors.size && batch.plans.length > 0,
    errors: [...batch.errors].map(([id, message]) => ({ id, name: name(id), message })),
    results,
    conflicts: batch.conflicts.map((c) => ({ path: c.path.map(name), key: showKey(c.key) })),
    plans: batch.plans.map((plan) => {
      const result = reader(plan.final);
      return {
        id: plan.item.p.id,
        name: plan.item.p.name,
        notes: plan.notes,
        newIgnores: plan.newIgnores.map((key) => ({ key, label: showKey(key) })),
        clearing: !plan.state,
        baseline:
          plan.state &&
          (!plan.item.state || fingerprint(plan.state) !== fingerprint(plan.item.state)),
        missing: plan.ops.missing,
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
      batch.plans.map((p) => p.item.p.name).join(", "),
    ...batch.warnings,
    ...view.plans.flatMap((p) => [
      ...(p.clearing ? ["Clear the comparison baseline in " + p.name] : []),
      ...(p.newIgnores.length
        ? ["Ignore in " + p.name + " · " + p.newIgnores.map((i) => i.label).join(", ")]
        : []),
      ...(p.removed.length ? ["Uninstall in " + p.name + " · " + p.removed.join(", ")] : []),
    ]),
    "The comparison baseline may include readable settings and sync across devices. Changes cannot be undone from the baseline.",
  ].join("\n");
}
