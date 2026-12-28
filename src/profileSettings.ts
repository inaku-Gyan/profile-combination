import { preflight } from "./apply.js";
import { check, object, parseSettings, prefix, type Document } from "./config.js";
import { isDeepStrictEqual } from "node:util";
import type { Direction, Selection } from "./merge.js";
import { preview, type Batch } from "./plan.js";
import type { Snapshot } from "./snapshot.js";
import { groupSettings, showKey } from "./units.js";

export type SettingsDiff = {
  profile: string;
  mode: Direction;
  left: Document;
  right: Document;
  warnings: string[];
};

export function settingsPlan(snap: Snapshot, id: string, mode: Direction, choices?: unknown) {
  const target = { id, resource: "settings" } as const;
  const batch = preview(snap, { target, mode });
  const plan = batch.plans[0];
  check(plan && !batch.errors.size, batch.errors.get(id) ?? "Cannot resolve settings.");
  if (choices === undefined) return batch;
  check(mode === "import" && object(choices), "Invalid import choices.");
  const decisions = new Map<string, Selection>();
  const ignored = new Set<string>();
  for (const row of plan.rows) {
    if (!row.conflict) continue;
    const choice = choices[row.key];
    if (choice === "ignore" && !row.ignoreProblem) {
      ignored.add(row.key);
      continue;
    }
    check(
      ((choice === "inherit" || choice === "defined") && !row.protectedChild) ||
        (choice === "override" && row.local !== undefined) ||
        (choice === "delete" && !row.preventRemove),
      "Resolve the import conflict for " + showKey(row.key) + ".",
    );
    decisions.set(row.key, { choice, signature: row.signature });
  }
  return preview(snap, {
    target,
    mode,
    decisions: new Map([[id, decisions]]),
    ignores: new Map([[id, ignored]]),
  });
}

export function compareSettings(batch: Batch) {
  const plan = batch.plans[0]!;
  return {
    id: plan.item.p.id,
    kind: batch.mode === "import" ? ("import" as const) : ("validate" as const),
    rows: plan.rows
      .filter((row) =>
        batch.mode === "import" ? row.conflict : !isDeepStrictEqual(row.local, row.defined),
      )
      .map(({ key, local, defined, upstream, preventRemove, protectedChild, ignoreProblem }) => ({
        key,
        label: showKey(key),
        local,
        defined,
        upstream,
        preventRemove,
        ignoreProblem,
        protectedChild,
      })),
  };
}
export type SettingsReview = ReturnType<typeof compareSettings>;

export async function settingsDiff(snap: Snapshot, batch: Batch): Promise<SettingsDiff> {
  const texts = await preflight(snap, batch);
  const plan = batch.plans[0]!;
  const p = plan.item.p;
  const key = prefix + "settings";
  // Keep a missing declaration distinct from an explicit empty one.
  const rules = (data: Document) => (Object.hasOwn(data, key) ? { [key]: data[key] } : {});
  return {
    mode: batch.mode,
    profile: p.name,
    warnings: batch.warnings,
    left: batch.mode === "apply" ? groupSettings(plan.item.raw) : rules(p.data),
    right:
      batch.mode === "apply" ? groupSettings(plan.actual) : rules(parseSettings(texts.get(p.id)!)),
  };
}
