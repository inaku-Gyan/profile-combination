import { isDeepStrictEqual } from "node:util";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  check,
  config,
  parseSettings,
  fromSettings,
  patch,
  prefix,
  reason,
  type Config,
  type Rules,
  type Edit,
  resourceNames,
  listOf,
  withList,
} from "./config.js";
import { filtered, recordedIgnore, ruleIssues } from "./ignore.js";
import { operations, type Operation } from "./extensions.js";
import { fingerprint, trace, type Graph } from "./graph.js";
import { builtIn, checkDir, readOptional, writable } from "./profiles.js";
import {
  bindingPath,
  eligible,
  fileOf,
  snapshot,
  stamp,
  type Environment,
  type Snapshot,
} from "./snapshot.js";
import { decode, encode, stateKey, type State } from "./state.js";
import {
  settings,
  asList,
  settingsEdits,
  settingContent,
  regroup,
  valueAt,
  unit,
  pathOf,
  showKey,
} from "./units.js";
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
  for (const k of ["id", "sources"] as const) {
    if (fingerprint(before[k]) !== fingerprint(after[k]))
      edits.push({ path: [prefix + k], value: after[k] === "" ? undefined : after[k] });
  }
  for (const name of resourceNames)
    for (const field of ["ignore", "remove"] as const)
      if (fingerprint(before[name][field]) !== fingerprint(after[name][field]))
        edits.push({ path: [prefix + name, field], value: after[name][field] });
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
    const invalid = ruleIssues(current.catalog, { ...p, config: next }, current.globalExtensions);
    check(!invalid.length, invalid.map((issue) => issue.message).join(" "));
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
function prepare(plan: Plan, rules: Rules): Edit[] {
  const { item, state, final } = plan;
  const conf = withList(
    { ...item.p.config, sources: state.definition.sources },
    "remove",
    listOf(state.definition, "remove"),
  );
  const additions = asList(plan.newIgnores);
  conf.settings.ignore = [...conf.settings.ignore, ...additions.settings];
  conf.extensions.ignore = [...conf.extensions.ignore, ...additions.extensions];
  // Only reached after every CLI operation succeeds. Compute this in advance
  // so an oversized state can never fail after an install has started.
  const installed = new Set(state.installed);
  for (const op of plan.ops.actions) if (op.install) installed.add(op.id);
  const linked = [...installed].filter((k) => !state.definition.own.has(k) && final.has(k));
  return [
    ...settingsEdits(item.p.data, item.raw, regroup(final, rules)),
    ...configEdits(item.p.config, conf),
    { path: [stateKey], value: encode({ ...state, installed: linked }) },
  ];
}

function involved(batch: Batch) {
  return [...new Set(batch.plans.flatMap((p) => p.graph.order.map((n) => n.id)))];
}
function verifyBatch(expected: Snapshot, now: Snapshot, batch: Batch) {
  verify(expected, now, involved(batch));
  if (batch.mode === "sync") {
    for (const [id, item] of now.items)
      check(
        !item.p.uncertainScope &&
          (!eligible(item) || (expected.items.has(id) && eligible(expected.items.get(id)!))),
        "The sync scope changed. Refresh the preview.",
      );
  }
}

function checkedText(snap: Snapshot, id: string, edits: Edit[], state: State) {
  const { p } = snap.items.get(id)!;
  writable(p);
  const text = patch(p.text ?? "{}\n", edits);
  const candidate = parseSettings(text);
  const { rules, shared } = snap.catalog;
  const issues = ruleIssues(
    snap.catalog,
    { ...p, data: candidate, config: fromSettings(candidate) },
    snap.globalExtensions,
  );
  check(!issues.length, issues.map((i) => i.message).join(" "));
  for (const entry of state.definition.settings.ignore) {
    const key = unit(entry),
      path = pathOf(key);
    check(
      isDeepStrictEqual(valueAt(candidate, path), valueAt(p.data, path)),
      "This edit would change the ignored setting " + showKey(key) + " in " + p.name + ".",
    );
  }
  check(
    decode(candidate) &&
      settingContent(
        filtered(settings(candidate, rules, shared), recordedIgnore(state.definition)),
      ) === state.content,
    "The settings edit does not match the reviewed result for " + p.name + ".",
  );
  return text;
}

// Recheck the whole read set both before confirmation and under the write lock.
export async function preflight(snap: Snapshot, batch: Batch) {
  check(!batch.pending, "Choose an action for every change.");
  check(
    batch.plans.length &&
      !batch.errors.size &&
      batch.plans.every((p) => p.restore === (batch.mode === "restore") && !p.ops.skipped.size) &&
      (batch.mode === "sync" || !batch.metadata.size),
    "No safe operations selected.",
  );
  const now = await snapshot(snap.env);
  verifyBatch(snap, now, batch);
  const texts = new Map<string, string>();
  for (const plan of batch.plans) {
    const id = plan.item.p.id;
    check(
      plan.ops.actions.every((op) => !plan.state.definition.extensions.ignore.includes(op.id)),
      "This operation would change an ignored extension.",
    );
    check(!plan.ops.actions.length || snap.env.run, "Local desktop CLI unavailable.");
    texts.set(id, checkedText(now, id, prepare(plan, now.catalog.rules), plan.state));
  }
  for (const [id, state] of batch.metadata)
    texts.set(id, checkedText(now, id, [{ path: [stateKey], value: encode(state) }], state));
  return texts;
}

async function changeExtension(expected: Snapshot, plan: Plan, op: Operation) {
  const { id, name } = plan.item.p;
  const item = expected.items.get(id)!;
  const { env } = expected;
  // A reviewed pack removal may have already removed a listed member.
  if (item.installed.has(op.id) === op.install) return;
  check(env.run && !item.extensionIssue, "Local extension management unavailable.");
  const safety = operations(
    item.installed,
    expected.items.get(builtIn)!.installed,
    filtered(item.raw, recordedIgnore(plan.state.definition)),
    plan.final,
  );
  check(
    safety.actions.some((a) => a.id === op.id && a.install === op.install),
    safety.skipped.get(op.id) ?? "The extension operation changed.",
  );
  let problem: string | undefined;
  try {
    await env.run(item.p, op);
  } catch (error) {
    problem = reason(error);
  }
  const after = await snapshot(env);
  const updated = after.items.get(id);
  check(
    updated &&
      !updated.extensionIssue &&
      !updated.p.problems.length &&
      updated.p.text === item.p.text &&
      updated.p.name === name &&
      !updated.p.sharedExtensions &&
      !updated.p.sharedSettings,
    "Target changed during extension management. Refresh first.",
  );
  const applied = updated.installed.has(op.id) === op.install;
  if (problem !== undefined)
    throw new Error(problem + (applied ? " The requested change took effect." : ""));
  check(applied, "CLI did not apply the requested change.");
  for (const key of new Set([...item.installed.keys(), ...updated.installed.keys()])) {
    const previous = item.installed.get(key),
      current = updated.installed.get(key);
    if (key === op.id || (!current && plan.ops.actions.some((a) => !a.install && a.id === key)))
      continue;
    check(
      previous && current && fingerprint(previous) === fingerprint(current),
      "Unexpected extension change for " + key + ". Review the installed list.",
    );
  }
  expected.items.set(id, updated);
  verify(expected, after, [id]);
}

interface Step {
  name: string;
  label: string;
  run: () => Promise<void>;
}
function steps(expected: Snapshot, batch: Batch, texts: Map<string, string>) {
  const result: Step[] = [];
  function write(id: string, label: string) {
    const { p } = expected.items.get(id)!;
    const text = texts.get(id)!;
    result.push({
      name: p.name,
      label,
      async run() {
        const before = expected.items.get(id)!;
        await replace(fileOf(p), p.text, text, expected.env);
        const saved = (await snapshot(expected.env)).items.get(id);
        check(
          saved &&
            saved.p.text === text &&
            !saved.p.problems.length &&
            stamp({ ...before, p: { ...before.p, text } }) === stamp(saved),
          "Could not verify the written settings.",
        );
        expected.items.set(id, saved);
      },
    });
  }
  for (const plan of batch.plans) {
    const { id, name } = plan.item.p;
    for (const op of plan.ops.actions)
      result.push({
        name,
        label: (op.install ? "Install " : "Remove ") + op.id,
        run: () => changeExtension(expected, plan, op),
      });
    write(id, plan.restore ? "Restore settings and definition" : "Sync settings and definition");
  }
  for (const id of batch.metadata.keys()) write(id, "Update source recovery point");
  result.push({
    name: "Local profiles",
    label: "Save source bindings",
    run: () =>
      bind(
        expected,
        batch.plans.map((p) => p.graph),
        batch.mode === "restore",
      ),
  });
  return result;
}

export async function apply(snap: Snapshot, batch: Batch): Promise<Result[]> {
  return locked(snap.env, async () => {
    const texts = await preflight(snap, batch);
    const expected = { ...snap, items: new Map(snap.items) };
    const report: Result[] = [];
    let failed = false;
    for (const step of steps(expected, batch, texts)) {
      const { name, label } = step;
      if (failed) {
        report.push({ name, ok: false, message: "Not run · " + label });
        continue;
      }
      try {
        verifyBatch(expected, await snapshot(snap.env), batch);
        await step.run();
        report.push({ name, ok: true, message: "Completed · " + label });
      } catch (error) {
        report.push({ name, ok: false, message: "Failed · " + label + " · " + reason(error) });
        failed = true;
      }
    }
    return report;
  });
}
