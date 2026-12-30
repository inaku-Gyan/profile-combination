import { check, language, listOf, object, withList, type Config } from "./config.js";
import { filtered, ignored, overlaps, protectedChild } from "./ignore.js";
import { fingerprint, layers, setting, type Graph, type Resource, type Units } from "./graph.js";
import { builtIn, role, scope } from "./profiles.js";
import type { Local, Snapshot } from "./snapshot.js";
import { expand, type Probes } from "./requirements.js";
import {
  ancestors,
  asList,
  groupSettings,
  listKeys,
  managed,
  overlay,
  pathOf,
  regroup,
  remove,
  showKey,
  settings,
  unit,
  valueAt,
  within,
} from "./units.js";

export type Direction = "apply" | "import";
export interface Decision {
  key: string;
  local: unknown;
  upstream: unknown;
  defined: unknown;
  provider: string | undefined;
  choice: "inherit" | "override" | "delete";
  group: "new" | "review" | "unchanged";
}
export interface Definition {
  own: Units;
  remove: Set<string>;
}
export function definition(snap: Snapshot, item: Local, resource?: Resource): Definition {
  const { p, raw } = item;
  if (role(p) !== "target") return { own: raw, remove: new Set() };
  if (resource === "extensions")
    return {
      own: new Map(p.config.extensions.install.map((id) => [id, true])),
      remove: new Set(p.config.extensions.remove),
    };
  const own = settings(p.config.settings.override, snap.catalog.rules, snap.catalog.shared);
  for (const id of p.config.extensions.install) own.set(id, true);
  return { own, remove: new Set(listKeys(listOf(p.config, "remove"))) };
}

// Replay each layer's local declarations once per resource. An ignored item
// makes no contribution and cannot hide an ancestor reached via this layer.
export function combine(graph: Graph, defs: Map<string, Definition>, global: ReadonlySet<string>) {
  const values: Units = new Map(),
    by = new Map<string, string>();
  for (const resource of ["settings", "extensions"] as const) {
    for (const p of layers(graph, resource)) {
      const def = defs.get(p.id)!;
      const accepts = (key: string) =>
        setting(key) === (resource === "settings") && !global.has(key);
      function supplied(key: string) {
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
    }
  }
  return { values, by };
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

function decide(
  def: Definition,
  key: string,
  choice: Decision["choice"],
  value: unknown,
  active: Set<string>,
) {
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

function updateConfig(config: Config, def: Definition, initialRemove: Set<string>) {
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
  return result;
}

export function compare(
  snap: Snapshot,
  graph: Graph,
  defs: Map<string, Definition>,
  mode: Direction,
  probes: Probes = new Map(),
) {
  const p = graph.root,
    item = snap.items.get(p.id)!;
  const { ignore } = item;
  const enabled = scope(p);
  if (graph.resource) enabled[graph.resource === "settings" ? "extensions" : "settings"] = false;
  const { rules, shared } = snap.catalog;
  const { globalExtensions: global } = snap;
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
  const active = new Set([
    ...current.keys(),
    ...upstream.keys(),
    ...def.own.keys(),
    ...wanted.keys(),
  ]);
  // An atomic value on either side takes precedence over its individual children.
  for (const k of active) if (ancestors(k).some((parent) => active.has(parent))) active.delete(k);
  for (const k of def.remove) if (!overlaps(active, k)) active.add(k);
  const rows: Decision[] = [];
  const explicit = new Set(def.own.keys());
  for (const key of active) {
    if (!track(key) || ignored(ignore, key) || item.installed.get(key)?.origin === "manual")
      continue;
    const local = localValue(key),
      up = offer(key),
      defined = desired(key);
    const present = local !== undefined;
    const own = overlaps(explicit, key),
      removed = overlaps(def.remove, key);
    const provider =
      from.by.get(key) ??
      ancestors(key)
        .reverse()
        .map((k) => from.by.get(k))
        .find(Boolean) ??
      [...from.by].find(([k]) => within(k, key))?.[1];
    const different = !same(local, defined);
    const unsafe = protectedChild(ignore, p.data, key, defined);
    check(mode !== "apply" || !unsafe, showKey(key) + " would replace ignored " + unsafe + ".");
    const choice = own ? "override" : removed ? "delete" : "inherit";
    // Only differing units change ownership. Preserve explicit pins and broad
    // exclusions when the current value already agrees with the definition.
    if (mode === "import" && different) {
      const next = same(local, up) ? "inherit" : present ? "override" : "delete";
      decide(def, key, next, local, active);
    }
    rows.push({
      key,
      local,
      upstream: up,
      defined,
      provider,
      choice,
      group: !different ? "unchanged" : present ? "review" : "new",
    });
  }
  if (mode === "import") def.own = regroup(def.own, rules);
  const config = mode === "import" ? updateConfig(p.config, def, initialRemove) : p.config;
  const final = mode === "import" ? resolved(direct, def) : wanted;
  return {
    rows,
    def,
    config,
    final,
    actual: mode === "import" ? current : final,
    current,
    expanded: initial,
  };
}
