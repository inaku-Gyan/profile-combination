import { preflight } from "./apply.js";
import { check, parseSettings, prefix, type Document } from "./config.js";
import { isDeepStrictEqual } from "node:util";
import { setting } from "./identifiers.js";
import type { Decision, Direction } from "./merge.js";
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

export function settingsPlan(snap: Snapshot, id: string, mode: Direction) {
  const target = { id, resource: "settings" } as const;
  const batch = preview(snap, { target, mode });
  const plan = batch.plans[0];
  check(plan && !batch.errors.size, batch.errors.get(id) ?? "Cannot resolve settings.");
  return batch;
}

export function settingDiffers(row: Decision) {
  return setting(row.key) && !isDeepStrictEqual(row.local, row.defined);
}

export function compareSettings(batch: Batch) {
  const plan = batch.plans[0]!;
  return {
    id: plan.item.p.id,
    rows: plan.rows.filter(settingDiffers).map(({ key, local, defined, upstream }) => ({
      key,
      label: showKey(key),
      local,
      defined,
      upstream,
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
