import { locked, replace, verify } from "./writes.js";
import { isDeepStrictEqual } from "node:util";
import {
  extensionId,
  check,
  config,
  parseSettings,
  object,
  type Document,
  fromSettings,
  patch,
  prefix,
  reason,
  type Config,
  type Edit,
  resourceNames,
} from "./config.js";
import { effectiveIgnore, filtered, ruleIssues } from "./ignore.js";
import { redundant } from "./requirements.js";
import { extensionValues, inventory, operations, type Operation } from "./extensions.js";
import { fingerprint, trace, type Bindings, type Graph, type Resource } from "./graph.js";
import { builtIn, readOptional, writable, role } from "./profiles.js";
import { bindingPath, fileOf, snapshot, stamp, type Snapshot } from "./snapshot.js";
import { decode, encode, stateKey } from "./state.js";
import {
  groupSettings,
  settings,
  settingsEdits,
  settingContent,
  valueAt,
  pathOf,
  showKey,
} from "./units.js";
import { prepare, planId, groupedProblems, type Batch, type Plan } from "./plan.js";

function configEdits(before: Config, after: Config): Edit[] {
  const edits: Edit[] = [];
  for (const k of ["id", "root", "sources"] as const) {
    if (fingerprint(before[k]) !== fingerprint(after[k]))
      edits.push({ path: [prefix + k], value: after[k] === "" ? undefined : after[k] });
  }
  for (const name of resourceNames)
    for (const field of ["ignore", "remove"] as const)
      if (fingerprint(before[name][field]) !== fingerprint(after[name][field]))
        edits.push({ path: [prefix + name, field], value: after[name][field] });
  if (fingerprint(before.extensions.install) !== fingerprint(after.extensions.install))
    edits.push({ path: [prefix + "extensions", "install"], value: after.extensions.install });
  if (fingerprint(before.settings.override) !== fingerprint(after.settings.override)) {
    const prior = before.settings.override;
    const changes = settingsEdits(
      prior,
      settings(prior, {}, new Set()),
      settings(after.settings.override, {}, new Set()),
    );
    for (const e of changes)
      edits.push({ path: [prefix + "settings", "override", ...e.path], value: e.value });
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

// A completed profile keeps its own direct bindings even if a later step fails.
function directBindings(previous: Bindings, graph: Graph): Bindings {
  const id = graph.root.id;
  return Object.fromEntries([
    ...Object.entries(previous).filter(([key]) => graph.resource || !ownedBy(key, id)),
    ...Object.entries(graph.bindings).filter(([key]) => ownedBy(key, id)),
  ]);
}

async function bind(old: Snapshot, bindings: Bindings) {
  const path = bindingPath(old.env);
  const before = await readOptional(path);
  check(
    fingerprint(JSON.parse(before ?? "{}")) === fingerprint(old.bindings),
    "Bindings changed in another window.",
  );
  await replace(path, before, JSON.stringify(bindings), old.env);
}

export type Selection = { settings: boolean; extensions: boolean };
function selection(value: unknown): asserts value is Selection {
  check(
    object(value) && typeof value.settings === "boolean" && typeof value.extensions === "boolean",
    "Select settings or extensions.",
  );
}

// Read unconfigured profile contents only after the user chooses to initialize.
export async function initialize(snap: Snapshot, id: string, include: unknown) {
  selection(include);
  const p = snap.catalog.unmanaged?.get(id);
  check(
    p && (include.settings || include.extensions),
    "Choose an unmanaged target and at least one resource.",
  );
  writable(p);
  const { env, catalog } = snap;
  const base = snap.items.get(builtIn)!;
  check(
    !base.p.problems.length && !env.dirty?.(fileOf(p)) && env.buffer?.(fileOf(p)) === undefined,
    "Check Default and save pending edits before initializing.",
  );
  const data = parseSettings(p.text ?? "{}");
  const ignore = effectiveIgnore(catalog, p);
  const definition: Document = { [prefix + "sources"]: [] };
  if (include.settings) {
    const values = filtered(settings(data, catalog.rules, catalog.shared), ignore);
    definition[prefix + "settings"] = { override: groupSettings(values) };
  }
  let installed;
  if (include.extensions) {
    check(
      env.extensions && !base.extensionIssue && !p.sharedExtensions,
      "Cannot initialize shared or unreadable extensions.",
    );
    installed = (await inventory(env.extensions, p.dir, env.builtin)) ?? new Map();
    const values = filtered(extensionValues(installed, base.installed), ignore);
    const inputs = {
      installed,
      global: base.installed,
      ignored: ignore,
      builtin: env.builtin,
      probes: new Map(),
    };
    for (const key of redundant(inputs, values, new Set(), new Map(), new Set()))
      values.delete(key);
    definition[prefix + "extensions"] = { install: [...values.keys()] };
  }
  const next = fromSettings(definition);
  const issues = ruleIssues(catalog, { ...p, data, config: next }, snap.globalExtensions);
  check(!issues.length, issues.map((issue) => issue.message).join(" "));
  return {
    id,
    include,
    definition,
    token: fingerprint([p.text, stamp(base), definition, ...(installed ?? [])]),
  };
}
export type Initialization = Awaited<ReturnType<typeof initialize>>;

export async function enroll(snap: Snapshot, id: string, kind: unknown, initial?: Initialization) {
  const before = snap.catalog.unmanaged?.get(id);
  check(before && (kind === "root" || kind === "target"), "Invalid profile or role.");
  writable(before);
  const { env } = snap;
  await locked(env, async () => {
    const current = await snapshot(env, "manage");
    const p = current.catalog.unmanaged?.get(id);
    check(p && isDeepStrictEqual(p, before), "Profile changed since preview. Refresh first.");
    writable(p);
    const file = fileOf(p);
    check(
      !env.dirty?.(file) && env.buffer?.(file) === undefined,
      "Save or discard pending user settings edits first.",
    );
    const original = p.text ?? "{}\n";
    parseSettings(original);
    if (initial) {
      check(kind === "target" && initial.id === id, "Invalid initialization preview.");
      const fresh = await initialize(current, id, initial.include);
      check(initial.token === fresh.token, "Initialization changed. Preview again.");
      const edits = Object.entries(fresh.definition).map(([key, value]) => ({
        path: [key],
        value,
      }));
      await replace(file, p.text, patch(original, edits), env);
      return;
    }
    const edit =
      kind === "root"
        ? { path: [prefix + "root"], value: true }
        : { path: [prefix + "sources"], value: [] };
    await replace(file, p.text, patch(original, [edit]), env);
  });
}

export type Section = Resource | "metadata";
function sectionConfig(snap: Snapshot, id: string, value: unknown, part?: Section) {
  if (!part) return config(value);
  const saved = snap.items.get(id)?.p.config;
  check(saved && object(value), "Missing profile configuration.");
  if (part === "metadata")
    return config({ ...saved, id: value.id, root: value.root, sources: value.sources });
  check(
    (part === "settings" || part === "extensions") && object(value[part]),
    "Invalid profile section.",
  );
  return config({ ...saved, [part]: value[part] });
}
export async function saveConfig(
  snap: Snapshot,
  id: string,
  value: unknown,
  rebind = false,
  empty?: unknown,
  part?: Section,
) {
  const next = sectionConfig(snap, id, value, part);
  const resource = part === "metadata" ? undefined : part;
  check(!resource || !rebind, "Only metadata can rebind sources.");
  const { env } = snap;
  await locked(env, async () => {
    const current = await snapshot(env);
    verify(snap, current, [id], resource);
    const { p, stateIssue } = current.items.get(id)!;
    check(
      !stateIssue || stateIssue.kind === "legacy" || stateIssue.kind === "corrupt",
      stateIssue?.message ?? "Invalid sync state.",
    );
    writable(p);
    check(
      !next.id || ![...current.items.values()].some((i) => i.p !== p && i.p.config.id === next.id),
      "Custom ID is already in use.",
    );
    check(part !== "extensions" || !p.sharedExtensions, "Extensions are shared with Default.");
    const invalid = ruleIssues(
      current.catalog,
      { ...p, config: next },
      current.globalExtensions,
    ).filter((i) => !resource || i.name.endsWith(resource));
    check(!invalid.length, invalid.map((issue) => issue.message).join(" "));
    const before = p.config;
    p.config = next;
    const bindings = { ...snap.bindings };
    if (rebind) for (const key of Object.keys(bindings)) if (ownedBy(key, id)) delete bindings[key];
    const graph = trace(current.catalog, p, bindings, resource);
    verify(
      snap,
      current,
      graph.order.map((parent) => parent.id),
      resource,
    );
    let edits = configEdits(before, next);
    if (empty !== undefined) {
      selection(empty);
      for (const k of resourceNames) {
        if (part && part !== k) continue;
        const key = prefix + k;
        const positive = k === "settings" ? "override" : "install";
        if (
          (k === "settings" ? Object.keys(next.settings.override) : next.extensions.install)
            .length ||
          next[k].remove.length
        )
          continue;
        const previous = p.data[key];
        if (!empty[k] || next.root) {
          edits = edits.filter(
            (e) => !(e.path[0] === key && (e.path[1] === positive || e.path[1] === "remove")),
          );
          if (object(previous))
            for (const field of [positive, "remove"])
              if (Object.hasOwn(previous, field))
                edits.push({ path: [key, field], value: undefined });
        } else if (
          !object(previous) ||
          (!Object.hasOwn(previous, positive) && !Object.hasOwn(previous, "remove"))
        ) {
          edits.push({ path: [key, positive], value: k === "settings" ? {} : [] });
        }
      }
    }
    if (
      before.root &&
      !next.root &&
      !Object.hasOwn(p.data, prefix + "sources") &&
      !next.sources.length
    )
      edits.push({ path: [prefix + "sources"], value: [] });
    await writeProfile(current, id, edits);
    const direct = directBindings(snap.bindings, graph);
    if (!isDeepStrictEqual(direct, snap.bindings)) await bind(snap, direct);
  });
}

export interface Result {
  name: string;
  ok: boolean;
  status?: "completed" | "failed" | "skipped" | "notRun";
  message: string;
}
function verifyBatch(expected: Snapshot, now: Snapshot, graph?: Graph) {
  if (graph?.resource) {
    const ids = graph.order.map((p) => p.id);
    verify(expected, now, ids, graph.resource);
    const current = trace(
      now.catalog,
      now.items.get(graph.root.id)!.p,
      now.bindings,
      graph.resource,
    );
    check(
      isDeepStrictEqual(graph.bindings, current.bindings),
      "The profile sources changed. Refresh first.",
    );
    for (const id of new Set([builtIn, ...ids])) {
      const item = now.items.get(id)!;
      check(
        !item.issues.some((i) => i.name.endsWith(graph.resource!)),
        "Cannot verify " + item.p.name + ".",
      );
    }
    return;
  }
  check(
    expected.items.size === now.items.size,
    "The managed profile scope changed. Refresh the preview.",
  );
  verify(expected, now, [...expected.items.keys()]);
  for (const item of now.items.values())
    check(!item.issues.length, "Cannot verify " + item.p.name + ".");
}

function checkedText(snap: Snapshot, plan: Plan, mode: Batch["mode"]) {
  const { item, state, actual, config: next } = plan;
  const p = item.p;
  writable(p);
  const edits: Edit[] = [];
  if (state) {
    if (mode === "apply" && plan.graph.resource !== "extensions")
      edits.push(...settingsEdits(p.data, item.raw, actual));
    edits.push(...configEdits(p.config, next));
    if (!item.state || fingerprint(item.state) !== fingerprint(state))
      edits.push({ path: [stateKey], value: encode(state, actual) });
  } else {
    check(
      p.config.root && mode === "apply" && (item.state || item.stateIssue?.kind === "legacy"),
      "Unexpected root change.",
    );
    edits.push({ path: [stateKey], value: undefined });
  }
  const text = patch(p.text!, edits);
  const candidate = parseSettings(text);
  const { rules, shared } = snap.catalog;
  const config = fromSettings(candidate);
  const issues = ruleIssues(
    snap.catalog,
    { ...p, data: candidate, config },
    snap.globalExtensions,
  ).filter((i) => !plan.graph.resource || i.name.endsWith(plan.graph.resource));
  check(!issues.length, issues.map((i) => i.message).join(" "));
  check(
    fingerprint(config) === fingerprint(next),
    "Edited definition does not match the plan for " + p.name + ".",
  );
  for (const key of item.ignore) {
    if (!key.startsWith("[")) continue;
    const path = pathOf(key);
    check(
      isDeepStrictEqual(valueAt(candidate, path), valueAt(p.data, path)),
      "This edit would change the ignored setting " + showKey(key) + " in " + p.name + ".",
    );
  }
  if (plan.graph.resource === "extensions") {
    const withoutState = (data: Document) => ({ ...data, [stateKey]: undefined });
    check(
      isDeepStrictEqual(withoutState(candidate), withoutState(p.data)),
      "An extension operation cannot edit settings or rules.",
    );
  }
  const saved = decode(candidate);
  check(
    state
      ? saved &&
          fingerprint(saved) === fingerprint(state) &&
          (plan.graph.resource === "extensions" ||
            settingContent(
              state.tracksSettings
                ? filtered(settings(candidate, rules, shared), item.ignore)
                : new Map(),
            ) === state.content)
      : !saved,
    "The settings edit does not match the reviewed result for " + p.name + ".",
  );
  return text;
}

export function sizeWarning(text: string) {
  const bytes = Buffer.byteLength(text, "utf8");
  return bytes > 100 * 1024
    ? "The settings file is " + bytes + " bytes. Settings Sync may skip files over 100 KB."
    : undefined;
}

export async function preflight(snap: Snapshot, batch: Batch) {
  check(!batch.pending, "Resolve all conflicts first.");
  check(!batch.errors.size, "No safe operations. Fix reported problems first.");
  const now = await snapshot(snap.env);
  if (batch.target) {
    const [plan] = batch.plans;
    check(
      batch.plans.length === 1 &&
        plan?.item.p.id === batch.target.id &&
        plan.graph.resource === batch.target.resource &&
        !batch.force,
      "Invalid profile operation.",
    );
  } else
    check(
      batch.plans.every((p) => !p.graph.resource),
      "Incomplete profile batch.",
    );
  verifyBatch(snap, now, batch.plans[0]?.graph);
  const ids = new Set(batch.plans.map((plan) => plan.item.p.id));
  if (!batch.target)
    for (const { p, state, stateIssue } of now.items.values()) {
      if (
        role(p) === "target" ||
        (p.config.root && (state || stateIssue?.kind === "legacy") && batch.mode === "apply")
      )
        check(ids.has(p.id), "Incomplete profile batch.");
    }
  const texts = new Map<string, string>();
  for (const plan of batch.plans) {
    const { p, ignore } = plan.item;
    if (plan.ops.skipped.size) continue;
    const installs = plan.expansion?.installs ?? [];
    check(
      plan.graph.resource !== "settings" || !(installs.length + plan.ops.actions.length),
      "Unexpected extension operation.",
    );
    check(
      installs.length === plan.ops.missing.length &&
        installs.every(
          (ext) =>
            batch.mode === "apply" && !ignore.has(ext.id) && plan.ops.missing.includes(ext.id),
        ) &&
        plan.ops.actions.every((op) => batch.mode === "apply" && !ignore.has(op.id)),
      "Unsafe extension operation.",
    );
    check(
      !(plan.ops.actions.length + installs.length) || snap.env.run,
      "Local desktop CLI unavailable.",
    );
    const text = checkedText(now, plan, batch.mode);
    const warning = sizeWarning(text);
    if (warning && !batch.warnings.includes(p.name + " · " + warning))
      batch.warnings.push(p.name + " · " + warning);
    texts.set(p.id, text);
  }
  return texts;
}

async function changeExtension(expected: Snapshot, plan: Plan, op: Operation) {
  const { id, name } = plan.item.p;
  const item = expected.items.get(id)!;
  const { env } = expected;
  // A reviewed pack removal may have already removed a listed member.
  if (!op.install && !item.installed.has(op.id)) return;
  check(env.run && !item.extensionIssue, "Local extension management unavailable.");
  if (op.install) {
    check(
      !item.installed.has(op.id) &&
        plan.final.has(op.id) &&
        op.install.id === op.id &&
        !expected.globalExtensions.has(op.id),
      "The planned installation changed.",
    );
    for (const id of op.install.requires)
      check(
        item.installed.has(id) ||
          expected.globalExtensions.has(id) ||
          expected.env.builtin?.has(id) ||
          id === extensionId,
        "Missing required dependency " + id + " for " + op.id + ".",
      );
  } else {
    const safety = operations(
      item.installed,
      expected.items.get(builtIn)!.installed,
      filtered(item.raw, plan.item.ignore),
      plan.final,
    );
    check(
      !safety.skipped.size && !safety.missing.length && safety.actions.some((a) => a.id === op.id),
      safety.skipped.get(op.id) ?? "The extension operation changed.",
    );
  }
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
  const installed = updated.installed.get(op.id);
  const applied = op.install ? !!installed : !installed;
  if (problem !== undefined)
    throw new Error(problem + (applied ? " The requested change took effect." : ""));
  check(applied, "CLI did not apply the requested change.");
  if (op.install)
    check(
      isDeepStrictEqual(installed, op.install),
      "The installed version, identity or scope of " +
        op.id +
        " differs from the preview. Inspect installed extensions.",
    );
  const affected = new Set([op.id]);
  if (!op.install)
    for (const id of affected)
      for (const member of item.installed.get(id)?.pack ?? [])
        if (item.installed.has(member)) affected.add(member);
  for (const key of new Set([...item.installed.keys(), ...updated.installed.keys()])) {
    const previous = item.installed.get(key),
      current = updated.installed.get(key);
    if (
      key === op.id ||
      (!current && affected.has(key) && plan.ops.actions.some((a) => a.id === key))
    )
      continue;
    check(
      previous && current && fingerprint(previous) === fingerprint(current),
      "Unexpected extension change for " + key + ". Review the installed list.",
    );
  }
  expected.items.set(id, updated);
  verifyBatch(expected, after, plan.graph);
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
            stamp({ ...before, p: { ...before.p, text } }, batch.target?.resource) ===
              stamp(saved, batch.target?.resource),
          "Could not verify the written settings.",
        );
        expected.items.set(id, saved);
      },
    });
  }
  let bindings = expected.bindings;
  for (const plan of batch.plans) {
    const { id, name } = plan.item.p;
    if (plan.ops.skipped.size) continue;
    for (const install of plan.expansion?.installs ?? []) {
      if (batch.mode === "apply")
        result.push({
          name,
          label: "Install " + install.id + " @ " + install.version,
          run: () => changeExtension(expected, plan, { id: install.id, install }),
        });
    }
    for (const op of plan.ops.actions)
      result.push({
        name,
        label: "Remove " + op.id,
        run: () => changeExtension(expected, plan, op),
      });
    if (texts.get(id) !== plan.item.p.text)
      write(
        id,
        !plan.state
          ? "Clear the former target baseline"
          : batch.mode === "apply"
            ? "Apply definitions"
            : "Import current settings",
      );
    const next = directBindings(bindings, plan.graph);
    if (!isDeepStrictEqual(next, bindings)) {
      bindings = next;
      result.push({
        name,
        label: "Save source bindings",
        async run() {
          await bind(expected, next);
          expected.bindings = next;
        },
      });
    }
  }
  return result;
}

export function skippedResults(batch: Batch): Result[] {
  return batch.plans
    .filter((p) => p.ops.skipped.size)
    .map((p) => ({
      name: p.item.p.name,
      status: "skipped",
      ok: false,
      message:
        (batch.target ? "Extension update skipped · " : "Skipped entire profile · ") +
        groupedProblems(p.ops.skipped)
          .map(({ ids, reason }) => reason + " Affected: " + ids.join(", "))
          .join(" "),
    }));
}

export async function apply(
  snap: Snapshot,
  batch: Batch,
  recheck = false,
  activity?: (label: string) => void,
): Promise<Result[]> {
  return locked(snap.env, async () => {
    if (batch.planId) check(batch.planId === planId(snap, batch), "Review the changed plan first.");
    if (recheck && batch.mode === "apply") {
      activity?.("Rechecking the confirmed plan and extension requirements…");
      const current = await snapshot(snap.env);
      verifyBatch(snap, current, batch.plans[0]?.graph);
      const fresh = await prepare(current, undefined, batch.target);
      check(
        fresh.planId === batch.planId,
        "The plan changed after preview. Refresh and review again.",
      );
    }
    const texts = await preflight(snap, batch);
    const expected = { ...snap, items: new Map(snap.items) };
    const report: Result[] = skippedResults(batch);
    let failed = false;
    for (const step of steps(expected, batch, texts)) {
      const { name, label } = step;
      if (failed) {
        report.push({ name, status: "notRun", ok: false, message: "Not run · " + label });
        continue;
      }
      try {
        activity?.(name + " · " + label);
        verifyBatch(expected, await snapshot(snap.env), batch.plans[0]?.graph);
        await step.run();
        report.push({ name, status: "completed", ok: true, message: "Completed · " + label });
      } catch (error) {
        report.push({
          name,
          status: "failed",
          ok: false,
          message: "Failed · " + label + " · " + reason(error),
        });
        failed = true;
      }
    }
    return report;
  });
}
