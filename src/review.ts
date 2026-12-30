import type { SettingsReview } from "./profileSettings.js";
import { extensionSources, providedExtensions } from "./profileExtensions.js";
import { inheritance } from "./inheritance.js";
import { setting, type Resource } from "./graph.js";
import { reader } from "./merge.js";
import {
  describe,
  downstreamIndex,
  groupedProblems,
  hasChanges,
  preview,
  targetIds,
  type Batch,
} from "./plan.js";
import { builtIn, profileIconId, role, scope } from "./profiles.js";
import { eligible, type Snapshot } from "./snapshot.js";
import { showKey } from "./units.js";
import type { Result } from "./apply.js";
import { unmanageStatus } from "./management.js";
import { editorSource } from "./ruleEditor.js";
import { settingsReference } from "./settingsReference.js";

// Compare each saved target once per resource. Branch buttons aggregate
// the very same local effects, even when the profile itself already matches.
export function effects(snap: Snapshot) {
  const importable = new Set<string>();
  const byResource = (resource: Resource) => {
    const index = downstreamIndex(snap, resource);
    const current = new Map<string, boolean>();
    const failures = new Map<string, string>();
    for (const [id, item] of snap.items) {
      if (!eligible(item) || !scope(item.p)[resource]) continue;
      const batch = preview(snap, { target: { id, resource } });
      const changed = batch.plans.some(hasChanges);
      current.set(id, changed);
      // A protected child can block overwriting a setting while still allowing
      // the profile to adopt its current value as a local rule.
      if (resource === "settings" && (changed || batch.errors.size)) {
        const imported = preview(snap, { target: { id, resource }, mode: "import" });
        if (!imported.errors.size && imported.plans.some(hasChanges)) importable.add(id);
      }
      const error = batch.errors.get(id);
      if (error) failures.set(id, error);
    }
    return (id: string) => {
      const item = snap.items.get(id)!;
      const own = !!current.get(id);
      const ids =
        role(item.p) === "inactive"
          ? new Set<string>()
          : targetIds(snap, { id, resource, downstream: true }, index);
      ids.delete(id);
      const affected = [...ids];
      const problem = [id, ...affected].map((key) => failures.get(key)).find(Boolean);
      return {
        current: own,
        downstream: ids.size > 0,
        branch: !problem && (own || affected.some((key) => current.get(key))),
        problem,
      };
    };
  };
  const settings = byResource("settings"),
    extensions = byResource("extensions");
  return new Map(
    [...snap.items.keys()].map((id) => [
      id,
      { settings: settings(id), extensions: extensions(id), importSettings: importable.has(id) },
    ]),
  );
}

export function display(
  snap: Snapshot,
  batch: Batch,
  results: Result[],
  invalidated: boolean,
  missing = new Map<string, string[]>(),
  available = effects(snap),
  settingsReview?: SettingsReview,
  reference = settingsReference(snap),
) {
  const name = (id: string) => snap.items.get(id)?.p.name ?? id;
  const ready = batch.plans.filter(hasChanges);
  return {
    settingsReview,
    ready: ready.length,
    prepared: !!batch.planId,
    planId: batch.planId,
    target: batch.target,
    tree: inheritance(snap.catalog, snap.bindings),
    referenceCounts: reference?.counts,
    globalIgnore: {
      settings: reference?.global.user ?? [],
      extensions: snap.catalog.globalIgnore.extensions,
    },
    mergeRules: reference?.rules ?? {},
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
      const { p } = item;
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
            (e.origin === "manual" || (roleName === "target" && !enabled.extensions)),
        )
        .map((e) => e.id);
      const owned: string[] = [],
        inherited: string[] = [];
      for (const key of item.raw.keys()) {
        if (setting(key)) continue;
        if (
          roleName === "target" &&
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
        unmanage: unmanageStatus(snap, p),
        shared: p.sharedSettings,
        sharedExtensions: p.sharedExtensions,
        problems: p.problems,
        effects: available.get(p.id)!,
        config: p.config,
        settingsFields: editorSource(p, "settings"),
        globalFields: p.id === builtIn ? editorSource(p, "global") : undefined,
        ignoredInstalled: [...item.installed.keys()].filter(
          (k) => item.ignore.has(k) && !snap.globalExtensions.has(k),
        ),
        missing: missing.get(p.id) ?? [],
        scope: enabled,
        explicit: scope({ ...p, config: { ...p.config, sources: [] } }),
        local,
        issues: plan ? groupedProblems(plan.ops.skipped) : [],
        eligible: eligible(item),
        role: roleName,
        blocked: batch.errors.get(p.id),
        extensionIssue: item.extensionIssue,
        ruleIssues: item.issues.map((i) => i.message),
        inventory,
        owned,
        inherited,
      };
    }),
    warnings: batch.warnings,
    invalidated,
    canApply:
      !invalidated &&
      !!batch.target?.downstream &&
      !!batch.planId &&
      !batch.errors.size &&
      ready.length > 0,
    errors: [...batch.errors].map(([id, message]) => ({ id, name: name(id), message })),
    results,
    plans: batch.plans.map((plan) => {
      const result = reader(plan.final);
      return {
        id: plan.item.p.id,
        name: plan.item.p.name,
        notes: plan.notes,
        summary: describe(plan, snap.globalExtensions),
        changed: hasChanges(plan),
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
          provider: r.provider ? name(r.provider) : undefined,
          skip: plan.ops.skipped.get(r.key),
        })),
      };
    }),
  };
}
export type View = ReturnType<typeof display>;
