import { isDeepStrictEqual } from "node:util";
import { sizeWarning, type Result } from "./apply.js";
import { check, parseSettings, patch, reason } from "./config.js";
import { compareForRebuild, extensionOrigin, preview, type Batch, type Plan } from "./plan.js";
import { builtIn, writable } from "./profiles.js";
import { fileOf, rebuildCandidate, snapshot, stamp, type Snapshot } from "./snapshot.js";
import { decode, encode, stateKey, stateVersion } from "./state.js";
import { settingContent, settingsEdits } from "./units.js";
import { locked, replace, verify } from "./writes.js";

interface Replacement {
  id: string;
  name: string;
  text: string;
  label: string;
}

interface Differences {
  kind: "different";
  settings: string[];
  missing: ({ id: string } & ReturnType<typeof extensionOrigin>)[];
  extra: string[];
}
type Blocked = { kind: "blocked"; message: string };
export type RebuildStatus =
  | { kind: "ready" }
  | Blocked
  | (Differences & { canApply: boolean; canImport: boolean });

// Check the same offline plan for the manager, confirmation and locked recheck.
// Only the write path needs the replacement text.
function inspect(comparison: Pick<Batch, "plans" | "errors">, id: string) {
  try {
    const issue = comparison.errors.get(builtIn) ?? comparison.errors.get(id);
    const plan = comparison.plans.find((q) => q.item.p.id === id);
    check(plan && !issue, issue ?? "Cannot resolve the profile definition.");
    return compareContent(plan);
  } catch (error) {
    return { kind: "blocked", message: reason(error) } as const;
  }
}

function compareContent(
  plan: Plan,
): Differences | { kind: "ready"; change: Replacement; inputs: string[] } {
  const { item, actual, state, ops } = plan;
  const { p } = item;
  writable(p);
  check(state && p.text && item.stateIssue, "No sync state to rebuild.");
  if (!ops.missing.length && !ops.removals.length)
    check(!ops.skipped.size, [...new Set(ops.skipped.values())].join(" "));
  // Missing or unreadable packages can hide dependencies. Zero scheduled
  // operations alone cannot establish a match.
  for (const id of plan.expansion?.ids ?? []) {
    const ext = item.installed.get(id);
    check(ext?.origin !== "gallery" || ext.verified, "Cannot verify dependencies of " + id + ".");
  }
  const settings = settingsEdits(p.data, item.raw, actual).map((e) => e.path.join(" › "));
  if (settings.length || ops.missing.length || ops.removals.length)
    return {
      kind: "different",
      settings,
      missing: ops.missing.map((id) => ({ id, ...extensionOrigin(plan, id) })),
      extra: ops.removals,
    };
  check(settingContent(item.raw) === state.content, "Cannot verify the current settings.");
  check(!ops.actions.length, "Cannot verify the extension list.");
  const text = patch(p.text, [{ path: [stateKey], value: encode(state, actual) }]);
  const saved = parseSettings(text);
  check(
    isDeepStrictEqual(decode(saved), state) &&
      isDeepStrictEqual({ ...saved, [stateKey]: p.data[stateKey] }, { ...p.data }),
    "Could not verify the state-only change.",
  );
  const version = item.stateIssue.kind === "legacy" ? "v" + item.stateIssue.version : "damaged";
  const label = [`${p.name} · ${version} → v${stateVersion}`, sizeWarning(text)]
    .filter(Boolean)
    .join(" · ");
  return {
    kind: "ready",
    change: { id: p.id, name: p.name, text, label },
    inputs: plan.graph.order.map((parent) => parent.id),
  };
}

export function rebuildChecks(snap: Snapshot, apply: Batch, imports?: Batch) {
  const checks = new Map<string, RebuildStatus>();
  for (const item of snap.items.values()) {
    if (!rebuildCandidate(item)) continue;
    const id = item.p.id;
    const legacy = item.stateIssue?.kind === "legacy";
    const result = inspect(legacy ? apply : compareForRebuild(snap, id), id);
    if (result.kind === "different") {
      const plan = apply.plans.find((p) => p.item.p.id === id);
      if (legacy) imports ??= preview(snap, { mode: "import" });
      checks.set(id, {
        ...result,
        canApply:
          legacy &&
          !apply.errors.size &&
          !!plan &&
          !plan.ops.skipped.size &&
          (!result.missing.length || !!snap.env.probe),
        canImport: legacy && !!imports && !imports.errors.size,
      });
    } else checks.set(id, result.kind === "ready" ? { kind: "ready" } : result);
  }
  return checks;
}

function explanation(result: Blocked | Differences) {
  if (result.kind === "blocked") return result.message;
  return [
    result.settings.length && "Settings differ · " + result.settings.join(", "),
    result.missing.length && "Missing extensions · " + result.missing.map((e) => e.id).join(", "),
    result.extra.length && "Extra extensions · " + result.extra.join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
}

function review(snap: Snapshot, id: string | undefined) {
  const single = id !== undefined;
  const candidates = [...snap.items.values()].filter(
    (item) =>
      rebuildCandidate(item) && (single ? item.p.id === id : item.stateIssue?.kind === "legacy"),
  );
  check(candidates.length, "No eligible sync state to rebuild. Refresh and check the profile.");
  const comparison = compareForRebuild(snap, id);
  const ready: Replacement[] = [];
  const skipped: Result[] = [];
  const inputs = new Set<string>();
  for (const { p } of candidates) {
    const result = inspect(comparison, p.id);
    if (result.kind === "ready") {
      ready.push(result.change);
      for (const parent of result.inputs) inputs.add(parent);
    } else {
      skipped.push({
        name: p.name,
        ok: false,
        status: "skipped",
        message: "Needs attention · " + explanation(result),
      });
    }
  }
  return { ready, skipped, inputs: [...inputs] };
}

export async function rebuild(
  snap: Snapshot,
  id: string | undefined,
  confirm: (title: string, detail: string, label: string) => Promise<boolean>,
): Promise<Result[] | undefined> {
  const { ready, skipped, inputs } = review(snap, id);
  if (!ready.length) return skipped;
  const detail = [
    "Only profileCombination.state will change. Definitions, settings, extensions and bindings stay as they are.",
    ...ready.map((r) => r.label),
    ...(skipped.length
      ? ["Outside this rebuild", ...skipped.map((r) => r.name + " · " + r.message)]
      : []),
    "State can contain readable settings and sync across devices.",
  ].join("\n");
  const count = ready.length === 1 ? "1 profile" : ready.length + " profiles";
  if (!(await confirm("Rebuild sync state for " + count + "?", detail, "Rebuild Sync State")))
    return;
  const { env } = snap;
  return locked(env, async () => {
    const current = await snapshot(env, "manage");
    verify(snap, current, inputs);
    check(
      isDeepStrictEqual(ready, review(current, id).ready),
      "The rebuild plan changed. Refresh first.",
    );
    // Excluded profiles stay visible in the tree. Report only the work the
    // user confirmed, so an excluded profile never looks like a failed write.
    const results: Result[] = [];
    let failed = false;
    for (const change of ready) {
      const { id, name, text } = change;
      if (failed) {
        results.push({
          name,
          ok: false,
          status: "notRun",
          message: "Not run after an earlier failure.",
        });
        continue;
      }
      try {
        const before = current.items.get(id)!;
        verify(current, await snapshot(env, "manage"), inputs);
        await replace(fileOf(before.p), before.p.text, text, env);
        const saved = (await snapshot(env, "manage")).items.get(id);
        check(
          saved?.state &&
            saved.p.text === text &&
            stamp(saved) === stamp({ ...before, p: { ...before.p, text } }),
          "Could not verify the written sync state.",
        );
        current.items.set(id, saved);
        results.push({
          name,
          ok: true,
          status: "completed",
          message: "Sync state rebuilt. Settings and extensions are unchanged.",
        });
      } catch (error) {
        failed = true;
        results.push({ name, ok: false, status: "failed", message: reason(error) });
      }
    }
    return results;
  });
}
