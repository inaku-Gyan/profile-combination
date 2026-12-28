import { check, language, listOf, object, withList, type Config } from "./config.js";
import { filtered, ignored, overlaps, protectedChild } from "./ignore.js";
import {
  differences,
  digests,
  fingerprint,
  layers,
  pathFrom,
  setting,
  type Graph,
  type Resource,
  type Units,
} from "./graph.js";
import { builtIn, role, scope } from "./profiles.js";
import type { Local, Snapshot } from "./snapshot.js";
import { expand, redundant, type Probes } from "./requirements.js";
import type { State } from "./state.js";
import {
  ancestors,
  asList,
  groupSettings,
  independent,
  listKeys,
  managed,
  overlay,
  pathOf,
  regroup,
  remove,
  settingContent,
  showKey,
  settings,
  unit,
  valueAt,
  within,
} from "./units.js";

export type Direction = "apply" | "import";
export type Choice = "inherit" | "override" | "delete" | "defined";
export interface Selection {
  choice: Choice;
  signature: string;
}
export interface Decision {
  key: string;
  local: unknown;
  upstream: unknown;
  defined: unknown;
  provider: string | undefined;
  choice: Choice | undefined;
  signature: string;
  localChange: boolean;
  sourceChange: boolean;
  definitionChange: boolean;
  conflict?: string[];
  waitingFor?: string;
  ignoreProblem?: string;
  protectedChild?: string;
  preventRemove: boolean;
  group: "new" | "review" | "unchanged";
}
export interface Definition {
  own: Units;
  remove: Set<string>;
  pending: Set<string>;
}
export function definition(snap: Snapshot, item: Local, resource?: Resource): Definition {
  const { p, raw } = item;
  if (role(p) !== "target" || (p.sharedExtensions && resource === "extensions"))
    return { own: raw, remove: new Set(), pending: new Set() };
  if (resource === "extensions")
    return {
      own: new Map(p.config.extensions.install.map((id) => [id, true])),
      remove: new Set(p.config.extensions.remove),
      pending: new Set(),
    };
  const own = settings(p.config.settings.override, snap.catalog.rules, snap.catalog.shared);
  for (const id of p.config.extensions.install) own.set(id, true);
  return { own, remove: new Set(listKeys(listOf(p.config, "remove"))), pending: new Set() };
}

// Replay each layer's local declarations once per resource. An ignored item
// makes no contribution and cannot hide an ancestor reached via this layer.
export function combine(graph: Graph, defs: Map<string, Definition>, global: ReadonlySet<string>) {
  const values: Units = new Map(),
    by = new Map<string, string>(),
    waiting = new Map<string, string>();
  for (const resource of ["settings", "extensions"] as const) {
    for (const p of layers(graph, resource)) {
      const def = defs.get(p.id)!;
      const accepts = (key: string) =>
        setting(key) === (resource === "settings") && !global.has(key);
      function supplied(key: string) {
        for (const k of waiting.keys()) if (within(k, key)) waiting.delete(k);
        by.set(key, p.id);
      }
      for (const key of def.remove)
        if (accepts(key)) {
          remove(values, key);
          supplied(key);
        }
      for (const [key, value] of def.own)
        if (accepts(key)) {
          overlay(values, key, value);
          supplied(key);
        }
      for (const key of def.pending) if (accepts(key)) waiting.set(key, p.id);
    }
  }
  return { values, by, waiting };
}

function resolved(upstream: Units, def: Definition) {
  const result = new Map(upstream);
  for (const key of def.remove) remove(result, key);
  for (const [key, value] of def.own) overlay(result, key, value);
  return result;
}

export function reader(values: Units) {
  const data = groupSettings(values);
  return (key: string) =>
    setting(key) ? valueAt(data, pathOf(key)) : values.has(key) ? true : undefined;
}
function same(a: unknown, b: unknown) {
  return a === b || (a !== undefined && b !== undefined && fingerprint(a) === fingerprint(b));
}

function decide(def: Definition, key: string, choice: Choice, value: unknown, active: Set<string>) {
  if (choice === "defined") return;
  remove(def.own, key);
  // Freeing one child of a removed object leaves its other known children removed.
  for (const mask of def.remove) {
    if (within(mask, key)) def.remove.delete(mask);
    else if (within(key, mask)) {
      def.remove.delete(mask);
      for (const sibling of active)
        if (within(sibling, mask) && sibling !== key) def.remove.add(sibling);
    }
  }
  if (choice === "delete") def.remove.add(key);
  if (choice === "override") overlay(def.own, key, value);
}

function updateConfig(
  config: Config,
  def: Definition,
  initialRemove: Set<string>,
  sharedExtensions: boolean,
  global: Set<string>,
) {
  // Keep the spelling and order of existing rules, including inactive shared keys.
  const keep = (k: string) => !initialRemove.has(k) || def.remove.has(k);
  const added = asList([...def.remove].filter((k) => !initialRemove.has(k)));
  const result = withList(config, "remove", {
    settings: [...config.settings.remove.filter((path) => keep(unit(path))), ...added.settings],
    extensions: [...config.extensions.remove.filter(keep), ...added.extensions],
  });
  result.settings.override = groupSettings(def.own);
  // Empty language groups have no merge units. Preserve their JSONC containers.
  for (const [key, value] of Object.entries(config.settings.override)) {
    if (language(key) && object(value) && !Object.keys(value).length)
      result.settings.override[key] ??= value;
  }
  if (sharedExtensions) result.extensions = config.extensions;
  else {
    const wanted = new Set([...def.own.keys()].filter((k) => !setting(k)));
    const retained = config.extensions.install.filter((id) => global.has(id) || wanted.delete(id));
    result.extensions.install = [...retained, ...wanted];
  }
  return result;
}

function baseline(
  snap: Snapshot,
  item: Local,
  actual: Units,
  upstream: Units,
  def: Definition,
  accepted: Set<string>,
  full: boolean,
  tracksDefaultSettings: boolean,
): State {
  const old = item.state;
  const enabled = scope(item.p);
  const { shared } = snap.catalog;
  const track = (k: string) =>
    !ignored(item.ignore, k) &&
    (setting(k)
      ? enabled.settings && managed(pathOf(k), shared)
      : enabled.extensions && !snap.globalExtensions.has(k));
  const keep = (k: string) =>
    !full && !!old && !overlaps(accepted, k) && !overlaps(item.ignore, k) && track(k);
  function advance(before: State["own"] = {}, after: State["own"]) {
    return Object.fromEntries([
      ...Object.entries(before).filter(([k]) => keep(k)),
      ...Object.entries(after).filter(([k]) => !keep(k) && track(k)),
    ]);
  }
  const removals = [
    ...(old?.remove ?? []).filter(keep),
    ...[...def.remove].filter((k) => !keep(k) && track(k)),
  ];
  return {
    actual: digests(actual),
    content: settingContent(actual),
    own: advance(old?.own, digests(def.own)),
    upstream: advance(old?.upstream, digests(upstream)),
    remove: removals.sort(),
    ignore: [...item.ignore].sort(),
    shared: [...shared].filter((k) => !snap.env.application?.includes(k)).sort(),
    tracksSettings: enabled.settings,
    tracksExtensions: enabled.extensions,
    tracksDefaultSettings,
    globalExtensions: [...snap.globalExtensions].sort(),
  };
}

// A partial sync must not acknowledge any changes to the other resource,
// even when its rules, ignore set, or installed values have changed.
function preserveOther(state: State, old: State | undefined, resource: Resource) {
  const selected = (key: string) => setting(key) === (resource === "settings");
  for (const name of ["actual", "upstream", "own"] as const) {
    state[name] = Object.fromEntries([
      ...Object.entries(state[name]).filter(([key]) => selected(key)),
      ...Object.entries(old?.[name] ?? {}).filter(([key]) => !selected(key)),
    ]);
  }
  for (const name of ["ignore", "remove"] as const)
    state[name] = [
      ...state[name].filter(selected),
      ...(old?.[name] ?? []).filter((key) => !selected(key)),
    ].sort();
  if (resource === "settings") {
    state.globalExtensions = old?.globalExtensions ?? [];
    state.tracksExtensions = old?.tracksExtensions ?? false;
  } else {
    state.content = old?.content ?? settingContent(new Map());
    state.tracksSettings = old?.tracksSettings ?? false;
    state.tracksDefaultSettings = old?.tracksDefaultSettings ?? false;
    state.shared = old?.shared ?? [];
  }
}

export function compare(
  snap: Snapshot,
  graph: Graph,
  defs: Map<string, Definition>,
  mode: Direction,
  force: boolean,
  selected?: Map<string, Selection>,
  probes: Probes = new Map(),
) {
  const p = graph.root,
    item = snap.items.get(p.id)!;
  const { state: old, ignore } = item;
  const enabled = scope(p);
  if (graph.resource) enabled[graph.resource === "settings" ? "extensions" : "settings"] = false;
  const { rules, shared } = snap.catalog;
  const { globalExtensions: global } = snap;
  const usesDefaultSettings = layers(graph, "settings").some(
    (n) => n.id === builtIn || n.sharedSettings,
  );
  const tracksDefaultSettings =
    usesDefaultSettings && snap.items.get(builtIn)!.p.text !== undefined;
  check(
    (!old?.tracksDefaultSettings && !item.stateIssue) ||
      !usesDefaultSettings ||
      tracksDefaultSettings,
    "Missing settings file for Default.",
  );
  const def = definition(snap, item);
  const from = combine(graph, defs, global);
  const direct = filtered(from.values, ignore);
  const inputs = {
    installed: item.installed,
    global: snap.items.get(builtIn)!.installed,
    builtin: snap.env.builtin,
    ignored: ignore,
    probes,
  };
  // Keep removal intent even when it suppressed an absent ID. A later local
  // install can reintroduce it. A repeated common ancestor cannot.
  const excluded = () =>
    new Set([
      ...[...from.by.keys()].filter((k) => !setting(k) && !from.values.has(k) && !def.own.has(k)),
      ...def.remove,
    ]);
  const providers = (demand: Units) => {
    const result = new Map(direct);
    const expanded = expand(inputs, demand.keys(), excluded());
    for (const id of expanded.ids) if (!demand.has(id)) result.set(id, true);
    return { expanded, result };
  };
  const current = new Map(item.raw);
  const track = (key: string) =>
    setting(key)
      ? enabled.settings && managed(pathOf(key), shared)
      : enabled.extensions && !global.has(key);
  for (const set of [def.remove, def.own, current])
    for (const k of set.keys()) if (!track(k) || ignored(ignore, k)) set.delete(k);
  const initialRemove = new Set(def.remove);
  const { result: upstream, expanded: initial } = providers(resolved(direct, def));
  const wanted = resolved(upstream, def);
  for (const id of wanted.keys()) if (!setting(id) && !initial.ids.has(id)) wanted.delete(id);
  const localValue = reader(current),
    offer = reader(upstream),
    desired = reader(wanted);
  const actualChanges = new Set(differences(old?.actual ?? {}, digests(current)));
  const edited = old?.content !== settingContent(current);
  const sourceChanges = new Set(differences(old?.upstream ?? {}, digests(upstream)));
  const declarations = new Set(differences(old?.own ?? {}, digests(def.own)));
  const oldMask = new Set(old?.remove),
    oldIgnore = new Set(old?.ignore);
  const oldShared = new Set(old?.shared);
  for (const k of [...oldMask, ...def.remove])
    if (oldMask.has(k) !== def.remove.has(k)) declarations.add(k);
  const active = new Set([
    ...current.keys(),
    ...upstream.keys(),
    ...def.own.keys(),
    ...wanted.keys(),
    ...from.waiting.keys(),
  ]);
  // If one side is atomic, compare its entire branch as a single decision.
  for (const k of active) if (ancestors(k).some((parent) => active.has(parent))) active.delete(k);
  for (const k of [...actualChanges, ...sourceChanges, ...declarations, ...def.remove]) {
    if (!overlaps(active, k)) active.add(k);
  }
  const accepted = new Set<string>();
  const rows: Decision[] = [];
  const explicit = new Set(def.own.keys());
  for (const key of active) {
    if (!track(key) || ignored(ignore, key) || item.installed.get(key)?.origin === "manual")
      continue;
    const local = localValue(key),
      up = offer(key),
      defined = desired(key);
    const present = local !== undefined;
    const isSetting = setting(key);
    const resumed = !isSetting && old?.globalExtensions.includes(key);
    const first =
      !old ||
      overlaps(oldIgnore, key) ||
      (isSetting
        ? !old.tracksSettings || !managed(pathOf(key), oldShared)
        : !old.tracksExtensions) ||
      !!resumed;
    const own = overlaps(explicit, key),
      removed = overlaps(def.remove, key);
    const localChange = !first && (!isSetting || edited) && overlaps(actualChanges, key);
    const sourceChange = !first && overlaps(sourceChanges, key);
    const definitionChange = !first && overlaps(declarations, key);
    const provider =
      from.by.get(key) ??
      ancestors(key)
        .reverse()
        .map((k) => from.by.get(k))
        .find(Boolean) ??
      [...from.by].find(([k]) => within(k, key))?.[1];
    const waitingFor =
      own || removed
        ? undefined
        : [...from.waiting].find(([k]) => within(k, key) || within(key, k))?.[1];
    const different = !same(local, defined);
    // An unmet extension requirement has no installation to lose. Preserve
    // the request until we have actually observed this ID installed.
    const uninstalled = !isSetting && !present && !old?.actual[key];
    const editedHere = localChange || (first && present);
    const conflict =
      mode === "import" &&
      editedHere &&
      different &&
      (!!resumed ||
        (first ? own || removed : definitionChange || (sourceChange && !own && !removed)));
    const child = protectedChild(ignore, p.data, key, up);
    const unsafe = protectedChild(ignore, p.data, key, defined);
    const preventRemove = overlaps(ignore, key);
    // JSON arrays turn missing values into null. Named fields keep the two choices distinct.
    const signature = fingerprint({
      mode,
      key,
      local,
      up,
      defined,
      provider,
      waitingFor,
      own,
      removed,
      child,
      unsafe,
      first,
      localChange,
      definitionChange,
      sourceChange,
    });
    check(mode !== "apply" || !unsafe, showKey(key) + " would replace ignored " + unsafe + ".");
    const pick = mode === "import" ? selected?.get(key) : undefined;
    let choice: Choice | undefined = own ? "override" : removed ? "delete" : "inherit";
    let edit: Choice | undefined;
    if (waitingFor) choice = undefined;
    else if (pick?.signature === signature) choice = edit = pick.choice;
    else if (conflict && !force) choice = undefined;
    else if (mode === "import" && !uninstalled && (force || editedHere)) {
      if (!present) {
        if (up !== undefined || removed) choice = edit = "delete";
        else choice = edit = "inherit";
      } else if (!same(local, up) || own) choice = edit = "override";
      else choice = edit = "inherit";
    }
    if (edit) decide(def, key, edit, local, active);
    if (!choice) def.pending.add(key);
    if (edit || first || localChange) accepted.add(key);
    const path = provider
      ? pathFrom(graph, provider, isSetting ? "settings" : "extensions")
      : undefined;
    const changed = localChange || sourceChange || definitionChange || different || !!edit;
    const row: Decision = {
      key,
      local,
      upstream: up,
      defined,
      provider,
      choice,
      signature,
      localChange,
      sourceChange,
      definitionChange,
      preventRemove,
      group: !choice ? "review" : first && !present ? "new" : changed ? "review" : "unchanged",
      ...(!choice && !waitingFor ? { conflict: path ?? [p.id] } : {}),
      ...(waitingFor ? { waitingFor } : {}),
      ...(child ? { protectedChild: child } : {}),
    };
    if (removed)
      row.ignoreProblem = "Clear the overlapping removal rule before ignoring this item.";
    else if (isSetting && !independent(pathOf(key), rules, p.data))
      row.ignoreProblem = "Ignore the entire setting or adjust mergeRules first.";
    rows.push(row);
  }
  if (mode === "import") {
    const fixed = new Set([...explicit, ...(selected?.keys() ?? [])]);
    for (const id of redundant(inputs, def.own, fixed, direct, excluded())) {
      def.own.delete(id);
      const row = rows.find((r) => r.key === id);
      if (row) row.choice = "inherit";
    }
  }
  def.own = regroup(def.own, rules);
  const config =
    mode === "import"
      ? updateConfig(p.config, def, initialRemove, p.sharedExtensions, global)
      : p.config;
  const { result: after, expanded } = providers(resolved(direct, def));
  const final = resolved(after, def);
  for (const id of final.keys()) if (!setting(id) && !expanded.ids.has(id)) final.delete(id);
  const actual =
    mode === "import"
      ? current
      : new Map(
          [...final].filter(
            ([k]) => setting(k) || current.has(k) || expanded.installs.some((e) => e.id === k),
          ),
        );
  const state = baseline(
    snap,
    item,
    actual,
    after,
    def,
    accepted,
    mode === "apply" || force,
    tracksDefaultSettings,
  );
  if (graph.resource) {
    preserveOther(state, old, graph.resource);
    if (mode === "import") {
      if (graph.resource === "settings") config.extensions = p.config.extensions;
      else config.settings = p.config.settings;
    }
  }
  // A profile sharing Default's extensions can still contribute those as a source.
  if (p.sharedExtensions) for (const [id, v] of item.raw) if (!setting(id)) def.own.set(id, v);
  return { rows, def, config, final, actual, state, current, expanded, initial };
}
