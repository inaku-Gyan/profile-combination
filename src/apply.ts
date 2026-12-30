import { bind, locked, replace, verify, verifyProtection } from "./writes.js";
import { editedRules } from "./ruleEditor.js";
import { isDeepStrictEqual } from "node:util";
import {
  extensionId,
  check,
  config,
  parseSettings,
  object,
  fromSettings,
  patch,
  prefix,
  reason,
  type Config,
  type Edit,
  resourceNames,
} from "./config.js";
import { filtered, ruleIssues } from "./ignore.js";
import { operations, type Operation } from "./extensions.js";
import {
  bindingKey,
  fingerprint,
  ownedBy,
  trace,
  type Bindings,
  type Graph,
  type Resource,
} from "./graph.js";
import { builtIn, writable, role } from "./profiles.js";
import { fileOf, snapshot, stamp, type Snapshot } from "./snapshot.js";
import { settings, settingsEdits, settingContent, valueAt, pathOf, showKey } from "./units.js";
import {
  prepare,
  planId,
  groupedProblems,
  targetIds,
  hasChanges,
  type Batch,
  type Plan,
} from "./plan.js";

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
// A completed profile keeps its own direct bindings even if a later step fails.
function directBindings(previous: Bindings, graph: Graph): Bindings {
  const id = graph.root.id;
  // A scoped trace sees only one resource. Preserve bindings used by the
  // other resource, but drop sources removed in a hand-edited settings file.
  const references = new Set(graph.root.config.sources.map((source) => bindingKey(id, source)));
  return Object.fromEntries([
    ...Object.entries(previous).filter(([key]) => !ownedBy(key, id) || references.has(key)),
    ...Object.entries(graph.bindings).filter(([key]) => ownedBy(key, id)),
  ]);
}

export type Selection = { settings: boolean; extensions: boolean };
function selection(value: unknown): asserts value is Selection {
  check(
    object(value) && typeof value.settings === "boolean" && typeof value.extensions === "boolean",
    "Select settings or extensions.",
  );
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
  const resource = part === "metadata" ? undefined : part;
  check(!resource || !rebind, "Only metadata can rebind sources.");
  const { env } = snap;
  await locked(env, async () => {
    if (resource !== "extensions") await verifyProtection(env);
    const current = await snapshot(env);
    verify(snap, current, [id], resource);
    const { p } = current.items.get(id)!;
    const edited =
      part === "settings" && object(value) && Object.hasOwn(value, "values")
        ? editedRules(p, part, value)
        : undefined;
    if (edited && !edited.changed) return;
    const next = edited
      ? fromSettings(edited.data, undefined, id === builtIn)
      : sectionConfig(snap, id, value, part);
    if (id === builtIn || (p.config.root && resource)) {
      check(
        resource && !rebind && !p.problems.length,
        "Only local ignore rules can be edited here.",
      );
      const restricted = {
        ...p.config,
        [resource]: { ...p.config[resource], ignore: next[resource].ignore },
      };
      check(isDeepStrictEqual(next, restricted), "Only local ignore rules can be edited here.");
      const issues = ruleIssues(
        current.catalog,
        { ...p, config: next },
        current.globalExtensions,
      ).filter((i) => i.name.endsWith(resource));
      check(!issues.length, issues.map((i) => i.message).join(" "));
      const text = edited?.text ?? patch(p.text ?? "{}\n", configEdits(p.config, next));
      check(
        isDeepStrictEqual(fromSettings(parseSettings(text), undefined, id === builtIn), next),
        "Could not verify ignore rules.",
      );
      await replace(fileOf(p), p.text, text, env);
      return;
    }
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
    let edits = edited ? [] : configEdits(before, next);
    if (!edited && empty !== undefined) {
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
    const text = edited?.text ?? patch(p.text ?? "{}\n", edits);
    await replace(fileOf(p), p.text, text, env);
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
function verifyBatch(expected: Snapshot, now: Snapshot, batch: Batch) {
  if (batch.target) {
    const { resource } = batch.target;
    const ids = new Set(batch.plans.map((p) => p.item.p.id));
    check(
      batch.plans.length === ids.size && isDeepStrictEqual(ids, targetIds(now, batch.target)),
      "The downstream profile scope changed. Refresh the preview.",
    );
    const inputs = new Set([
      batch.target.id,
      builtIn,
      ...batch.plans.flatMap((plan) => plan.graph.order.map((p) => p.id)),
    ]);
    verify(expected, now, [...inputs], resource);
    for (const id of inputs) {
      const item = now.items.get(id)!;
      check(
        !item.issues.some((i) => i.name.endsWith(resource)),
        "Cannot verify " + item.p.name + ".",
      );
    }
    for (const { graph, item } of batch.plans) {
      check(
        graph.resource === resource && graph.root.id === item.p.id,
        "Invalid profile operation.",
      );
      const current = trace(now.catalog, now.items.get(item.p.id)!.p, now.bindings, resource);
      check(
        isDeepStrictEqual(graph.bindings, current.bindings),
        "The profile sources changed. Refresh first.",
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
  const { item, actual, config: next } = plan;
  const p = item.p;
  writable(p);
  check(role(p) === "target" && p.text !== undefined, "Invalid profile target.");
  if (plan.graph.resource === "extensions") return p.text;
  const edits =
    mode === "apply" ? settingsEdits(p.data, item.raw, actual) : configEdits(p.config, next);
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
  check(
    settingContent(filtered(settings(candidate, rules, shared), item.ignore)) ===
      settingContent(actual) ||
      (!plan.graph.resource && !plan.rows.some((r) => r.key.startsWith("[")) && text === p.text),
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
  check(!batch.errors.size, "No safe operations. Fix reported problems first.");
  const now = await snapshot(snap.env);
  check(
    batch.mode === "apply" || (batch.target?.resource === "settings" && !batch.target.downstream),
    "Invalid import scope.",
  );
  verifyBatch(snap, now, batch);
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

async function changeExtension(expected: Snapshot, batch: Batch, plan: Plan, op: Operation) {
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
  verifyBatch(expected, after, batch);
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
    if (!hasChanges(plan)) continue;
    for (const install of plan.expansion?.installs ?? []) {
      if (batch.mode === "apply")
        result.push({
          name,
          label: "Install " + install.id + " @ " + install.version,
          run: () => changeExtension(expected, batch, plan, { id: install.id, install }),
        });
    }
    for (const op of plan.ops.actions)
      result.push({
        name,
        label: "Remove " + op.id,
        run: () => changeExtension(expected, batch, plan, op),
      });
    if (texts.get(id) !== plan.item.p.text)
      write(id, batch.mode === "apply" ? "Apply settings" : "Import settings");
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
      verifyBatch(snap, current, batch);
      const fresh = await prepare(current, undefined, batch.target);
      check(
        fresh.planId === batch.planId,
        "The plan changed after preview. Refresh and review again.",
      );
    }
    const texts = await preflight(snap, batch);
    if (batch.target?.resource !== "extensions") await verifyProtection(snap.env);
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
        verifyBatch(expected, await snapshot(snap.env), batch);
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
