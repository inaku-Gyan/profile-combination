import { isDeepStrictEqual } from "node:util";
import { sizeWarning, type Result } from "./apply.js";
import { check, parseSettings, patch, reason } from "./config.js";
import { compareForRebuild, type Plan } from "./plan.js";
import { builtIn, writable } from "./profiles.js";
import { canRebuild, fileOf, snapshot, stamp, type Snapshot } from "./snapshot.js";
import { decode, encode, stateKey, stateVersion } from "./state.js";
import { settingContent, settingsEdits } from "./units.js";
import { locked, replace, verify } from "./writes.js";

interface Replacement {
  id: string;
  name: string;
  text: string;
  label: string;
}

// No probes or CLI calls. A missing package can hide other dependencies, so
// zero scheduled actions alone does not establish that the lists match.
function replacement(plan: Plan) {
  const { item, actual, state, ops } = plan;
  const { p } = item;
  writable(p);
  check(state && p.text && item.stateIssue, "No sync state to rebuild.");
  const differences: string[] = [];
  const edits = settingsEdits(p.data, item.raw, actual);
  if (edits.length)
    differences.push("Settings differ · " + edits.map((e) => e.path.join(" › ")).join(", "));
  if (ops.missing.length) differences.push("Missing extensions · " + ops.missing.join(", "));
  if (ops.removals.length) differences.push("Extra extensions · " + ops.removals.join(", "));
  for (const id of plan.expansion?.ids ?? []) {
    const ext = item.installed.get(id);
    if (ext?.origin === "gallery" && !ext.verified)
      differences.push("Cannot verify dependencies of " + id + ".");
  }
  if (ops.skipped.size && !ops.missing.length && !ops.removals.length)
    differences.push(...new Set(ops.skipped.values()));
  check(
    !differences.length,
    differences.join(" · ") + "\nReview the definition and current content.",
  );
  check(settingContent(item.raw) === state.content, "Cannot verify the current settings.");
  check(!ops.actions.length && !ops.skipped.size, "Cannot verify the extension list.");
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
  return { id: p.id, name: p.name, text, label };
}

function review(snap: Snapshot, id: string | undefined) {
  const single = id !== undefined;
  const candidates = [...snap.items.values()].filter(
    (item) => canRebuild(item) && (single ? item.p.id === id : item.stateIssue?.kind === "legacy"),
  );
  check(candidates.length, "No eligible sync state to rebuild. Refresh and check the profile.");
  const { plans, errors } = compareForRebuild(snap, id);
  const ready: Replacement[] = [];
  const skipped: Result[] = [];
  const inputs = new Set<string>();
  for (const { p } of candidates) {
    try {
      const issue = errors.get(builtIn) ?? errors.get(p.id);
      const plan = plans.find((q) => q.item.p.id === p.id);
      check(plan && !issue, issue ?? "Cannot resolve the profile definition.");
      ready.push(replacement(plan));
      for (const parent of plan.graph.order) inputs.add(parent.id);
    } catch (error) {
      skipped.push({
        name: p.name,
        ok: false,
        status: "skipped",
        message: "Not rebuilt · " + reason(error),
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
    ...skipped.map((r) => r.name + " · " + r.message),
    "State can contain readable settings and sync across devices.",
  ].join("\n");
  if (!(await confirm("Rebuild sync state for matching profiles?", detail, "Rebuild Sync State")))
    return;
  const { env } = snap;
  return locked(env, async () => {
    const current = await snapshot(env, "manage");
    verify(snap, current, inputs);
    check(
      isDeepStrictEqual(ready, review(current, id).ready),
      "The rebuild plan changed. Refresh first.",
    );
    const results = [...skipped];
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
