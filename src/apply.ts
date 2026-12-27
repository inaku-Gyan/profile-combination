import { mkdir, open, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  check,
  config,
  parseSettings,
  patch,
  prefix,
  reason,
  type Config,
  type Edit,
} from "./config.js";
import { operations } from "./extensions.js";
import { fingerprint, setting, trace, type Graph } from "./graph.js";
import { builtIn, checkDir, readOptional, writable } from "./profiles.js";
import {
  bindingPath,
  fileOf,
  snapshot,
  sourceState,
  stamp,
  type Environment,
  type Snapshot,
} from "./snapshot.js";
import { checkpoint, decode, encode, stateKey } from "./state.js";
import { asExclusions, excluded, settings, settingsEdits, settingContent } from "./units.js";
import type { Batch, Plan } from "./plan.js";

async function replace(path: string, old: string | undefined, text: string, env: Environment) {
  if (old === text) return;
  const temp = path + "." + randomUUID() + ".tmp";
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    check(
      !env.dirty?.(path) && (await readOptional(path)) === old,
      "Settings changed after preview. Refresh and try again.",
    );
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
async function locked<T>(env: Environment, work: () => Promise<T>) {
  await mkdir(env.storage, { recursive: true });
  await checkDir(env.storage);
  const path = join(env.storage, "writing.lock");
  const file = await open(path, "wx", 0o600).catch(() => {
    throw new Error("Another profile update is in progress. Check " + path);
  });
  try {
    return await work();
  } finally {
    await file.close();
    await unlink(path);
  }
}
function configEdits(before: Config, after: Config): Edit[] {
  const edits: Edit[] = [];
  for (const k of ["id", "sources", "exclude"] as const) {
    if (fingerprint(before[k]) !== fingerprint(after[k]))
      edits.push({ path: [prefix + k], value: after[k] === "" ? undefined : after[k] });
  }
  return edits;
}
async function writeProfile(snap: Snapshot, id: string, edits: Edit[]) {
  const p = snap.items.get(id)!.p;
  writable(p);
  const text = patch(p.text ?? "{}\n", edits);
  await replace(fileOf(p), p.text, text, snap.env);
  return text;
}
function ownedBy(key: string, id: string) {
  return key.startsWith("[" + JSON.stringify(id) + ",");
}

async function bind(old: Snapshot, approved: Graph[], directOnly = false) {
  // Bind only the identities the user reviewed, even if a profile was recreated meanwhile.
  const { env } = old;
  const bindings = { ...old.bindings };
  for (const graph of approved) {
    const id = graph.root.id;
    for (const key of Object.keys(bindings)) if (ownedBy(key, id)) delete bindings[key];
    for (const [key, value] of Object.entries(graph.bindings))
      if (!directOnly || ownedBy(key, id)) bindings[key] = value;
  }
  const path = bindingPath(env);
  const before = await readOptional(path);
  check(
    fingerprint(JSON.parse(before ?? "{}")) === fingerprint(old.bindings),
    "Bindings changed in another window.",
  );
  if (fingerprint(bindings) !== fingerprint(old.bindings))
    await replace(path, before, JSON.stringify(bindings), env);
}

function verify(expected: Snapshot, now: Snapshot, ids: string[]) {
  check(
    fingerprint(expected.bindings) === fingerprint(now.bindings),
    "Profile bindings changed. Refresh first.",
  );
  for (const id of new Set([builtIn, ...ids])) {
    const a = expected.items.get(id),
      b = now.items.get(id);
    check(
      a && b && stamp(a) === stamp(b) && !b.p.problems.length,
      (a?.p.name ?? id) + " changed since preview. Refresh first.",
    );
  }
}

export async function saveConfig(snap: Snapshot, id: string, value: unknown, rebind = false) {
  const next = config(value);
  const { env } = snap;
  await locked(env, async () => {
    const current = await snapshot(env);
    verify(snap, current, [id]);
    const p = current.items.get(id)!.p;
    writable(p);
    check(
      !next.id || ![...current.items.values()].some((i) => i.p !== p && i.p.config.id === next.id),
      "Custom ID is already in use.",
    );
    const before = p.config;
    p.config = next;
    const bindings = { ...snap.bindings };
    if (rebind) for (const key of Object.keys(bindings)) if (ownedBy(key, id)) delete bindings[key];
    const graph = trace(current.catalog, p, bindings);
    verify(
      snap,
      current,
      graph.order.map((parent) => parent.id),
    );
    await writeProfile(current, id, configEdits(before, next));
    await bind(snap, [graph], true);
  });
}

export interface Result {
  name: string;
  ok: boolean;
  message: string;
}
function markIncomplete(plan: Plan, failed: Set<string>) {
  const old = plan.item.state;
  const state = plan.state;
  state.recovery = checkpoint(old) ?? null;
  state.pending = [...failed];
  const mask = new Set(excluded(state.definition.exclude));
  for (const key of failed) {
    for (const table of ["result", "upstream"] as const) {
      const previous = old?.[table][key];
      if (previous) state[table][key] = previous;
      else delete state[table][key];
    }
    if (old?.definition.own.has(key)) state.definition.own.set(key, old.definition.own.get(key));
    else state.definition.own.delete(key);
    if (plan.item.p.config.exclude.extensions.includes(key)) mask.add(key);
    else mask.delete(key);
  }
  state.definition.exclude = asExclusions(mask);
}
function prepare(plan: Plan): Edit[] {
  const { item, state, final } = plan;
  const conf = {
    ...item.p.config,
    exclude: state.definition.exclude,
    sources: state.definition.sources,
  };
  return [
    ...settingsEdits(item.p.data, item.raw, final),
    ...configEdits(item.p.config, conf),
    { path: [stateKey], value: encode(state) },
  ];
}
export function metadataEdit(snap: Snapshot, id: string): Edit | undefined {
  const item = snap.items.get(id)!;
  if (item.extensionIssue && item.state && Object.keys(item.state.result).some((k) => !setting(k)))
    return;
  const state = sourceState(item, snap.globalExtensions);
  if (
    item.state &&
    fingerprint(item.state.globalExtensions ?? []) === fingerprint(state.globalExtensions) &&
    item.state.globalExtensions !== undefined &&
    fingerprint(item.state.result) === fingerprint(state.result) &&
    fingerprint(item.state.definition.exclude) === fingerprint(state.definition.exclude) &&
    fingerprint(item.state.definition.sources) === fingerprint(state.definition.sources)
  )
    return;
  return { path: [stateKey], value: encode(state) };
}
async function execute(plan: Plan, expected: Snapshot, report: Result[]) {
  const { env } = expected;
  const { item, ops, state } = plan;
  const { name, id } = item.p;
  const ids = plan.graph.order.map((p) => p.id);
  let current = await snapshot(env);
  verify(expected, current, ids);
  // Validate all JSONC edits and state size before invoking the first external operation.
  const candidate = parseSettings(patch(item.p.text!, prepare(plan)));
  const { rules, shared } = current.catalog;
  check(
    decode(candidate) && settingContent(settings(candidate, rules, shared)) === state.content,
    "The settings edit does not match the reviewed result.",
  );
  const installed = new Set(state.installed);
  const failed = new Set(ops.skipped.keys());
  for (const [key, message] of ops.skipped)
    report.push({ name, ok: false, message: key + " · " + message });
  for (const op of ops.actions) {
    const actual = current.items.get(id)!;
    if (actual.installed.has(op.id) === op.install) continue; // A selected pack may already have removed it.
    const safety = operations(
      actual.installed,
      current.items.get(builtIn)!.installed,
      actual.raw,
      plan.final,
    );
    let problem = safety.skipped.get(op.id);
    if (!problem) {
      try {
        check(env.run && !actual.extensionIssue, "Local extension management unavailable.");
        await env.run(actual.p, op);
      } catch (e) {
        problem = reason(e);
      }
    }
    const after = await snapshot(env);
    const updated = after.items.get(id)!;
    verify(
      expected,
      after,
      ids.filter((k) => k !== id),
    );
    check(
      updated &&
        !updated.extensionIssue &&
        updated.p.text === item.p.text &&
        updated.p.name === name &&
        !updated.p.problems.length &&
        !updated.p.sharedExtensions,
      "Target changed during extension management. Refresh first.",
    );
    current = after;
    if (updated.installed.has(op.id) !== op.install) {
      failed.add(op.id);
      report.push({
        name,
        ok: false,
        message: op.id + " · " + (problem ?? "CLI did not apply the requested change."),
      });
      if (plan.restore)
        throw new Error("Recovery incomplete. The previous recovery point was preserved.");
    } else {
      if (op.install) installed.add(op.id);
      else installed.delete(op.id);
      report.push({ name, ok: true, message: (op.install ? "Installed " : "Removed ") + op.id });
    }
  }
  const actual = current.items.get(id)!;
  state.installed = [...installed].filter(
    (k) => actual.installed.has(k) && !state.definition.own.has(k),
  );
  if (failed.size) markIncomplete(plan, failed);
  const text = await writeProfile(current, id, prepare(plan));
  const refreshed = await snapshot(env);
  const saved = refreshed.items.get(id)!;
  check(
    saved?.p.text === text &&
      !saved.p.problems.length &&
      settingContent(saved.raw) === state.content,
    "Could not verify the written settings.",
  );
  expected.items.set(id, saved);
  report.push({
    name,
    ok: !failed.size,
    message: failed.size
      ? "Partial sync. Review the remaining extensions."
      : plan.restore
        ? "Definition restored."
        : "Sync complete.",
  });
  return !failed.size;
}

export async function apply(snap: Snapshot, batch: Batch): Promise<Result[]> {
  check(!batch.pending, "Choose an action for every change.");
  check(
    batch.plans.length && (!batch.conflicts.length || batch.plans.every((p) => p.restore)),
    "No safe operations selected.",
  );
  const { env } = snap;
  return locked(env, async () => {
    const report: Result[] = [];
    const expected = { ...snap, items: new Map(snap.items) };
    const complete = new Set<string>(),
      failed = new Set<string>();
    for (const plan of batch.plans) {
      const { id, name } = plan.item.p;
      try {
        check(
          plan.restore || !plan.graph.order.some((p) => failed.has(p.id)),
          "An upstream update failed.",
        );
        if (await execute(plan, expected, report)) complete.add(id);
        else failed.add(id);
      } catch (e) {
        failed.add(id);
        report.push({ name, ok: false, message: reason(e) });
      }
    }
    for (const id of batch.metadata) {
      if (!batch.plans.some((p) => complete.has(p.item.p.id) && p.graph.parents.has(id))) continue;
      const { name } = snap.items.get(id)!.p;
      try {
        const edit = metadataEdit(snap, id);
        if (!edit) continue;
        const current = await snapshot(env);
        verify(expected, current, [id]);
        await writeProfile(current, id, [edit]);
        report.push({ name, ok: true, message: "Updated comparison state only." });
      } catch (e) {
        report.push({ name, ok: false, message: reason(e) });
      }
    }
    if (complete.size)
      await bind(
        snap,
        batch.plans.filter((p) => complete.has(p.item.p.id)).map((p) => p.graph),
      );
    return report;
  });
}
