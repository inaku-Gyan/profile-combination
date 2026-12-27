import { refKey, listOf, withList, type Config, type Document } from "./config.js";
import { filtered, ignored, protectedChild, overlaps, recordedIgnore } from "./ignore.js";
import { builtIn } from "./profiles.js";
import {
  differences,
  digests,
  fingerprint,
  layers,
  setting,
  type Digests,
  type Graph,
  type Resource,
  type Units,
} from "./graph.js";
import { ancestors, asList, listKeys, groupTypes, overlay, remove, within } from "./units.js";

export type Choice = "inherit" | "override" | "delete";
export interface Definition extends Omit<Config, "id"> {
  own: Units;
}
export interface Baseline {
  globalExtensions: string[];
  definition: Definition;
  upstream: Digests;
  result: Digests;
  installed: string[];
}
export interface Contribution {
  values: Units;
  by: Map<string, string>;
  fresh: Set<string>;
  waiting?: Map<string, string>;
}
export function definition(config: Config, values: Units): Definition {
  // A pure source contributes its current entries. Only explicit exclusions mask earlier sources.
  return {
    sources: config.sources,
    settings: config.settings,
    extensions: config.extensions,
    own: new Map(values),
  };
}
export const kind = (key: string): Resource => (setting(key) ? "settings" : "extensions");
export function combine(
  graph: Graph,
  definitions: Map<string, Definition>,
  previous?: Baseline,
  globalExtensions: ReadonlySet<string> = new Set(),
  pending: ReadonlyMap<string, string[]> = new Map(),
): Contribution {
  const waiting = new Map<string, string>();
  function supplied(key: string, id: string) {
    for (const k of waiting.keys()) if (within(k, key)) waiting.delete(k);
    if (setting(key)) for (const k of by.keys()) if (within(k, key)) by.delete(k);
    by.set(key, id);
  }
  const values: Units = new Map();
  const by = new Map<string, string>();
  const fresh = new Set<string>();
  for (const resource of ["settings", "extensions"] as const) {
    const old = new Set(previous?.definition.sources.filter((s) => s[resource]).map(refKey));
    const oldNodes = new Set<string>();
    if (old.size) {
      const parents = new Map(graph.parents);
      parents.set(
        graph.root.id,
        (parents.get(graph.root.id) ?? []).filter((e) => old.has(refKey(e.source))),
      );
      for (const p of layers({ ...graph, parents }, resource)) oldNodes.add(p.id);
    }
    for (const p of layers(graph, resource)) {
      const shared = p.sharedExtensions && resource === "extensions";
      const def = definitions.get(shared ? builtIn : p.id)!;
      const sharedIgnore = shared ? new Set(definitions.get(p.id)!.extensions.ignore) : undefined;
      for (const key of listKeys(listOf(def, "remove")))
        if (kind(key) === resource && !globalExtensions.has(key) && !sharedIgnore?.has(key)) {
          remove(values, key);
          supplied(key, p.id);
        }
      for (const [key, value] of def.own)
        if (kind(key) === resource && !globalExtensions.has(key) && !sharedIgnore?.has(key)) {
          overlay(values, key, value);
          supplied(key, p.id);
          if (!oldNodes.has(p.id)) fresh.add(key);
          else fresh.delete(key);
        }
      for (const key of pending.get(p.id) ?? [])
        if (kind(key) === resource && !globalExtensions.has(key) && !sharedIgnore?.has(key))
          waiting.set(key, p.id);
    }
  }
  return { values, by, fresh, waiting };
}
export interface Decision {
  protectLocal?: boolean;
  ignoreProblem?: string;
  protectedChild?: string;
  preventRemove?: boolean;
  restoreOwn?: boolean;
  waitingFor?: string;
  conflict?: string[];
  key: string;
  local: unknown;
  upstream: unknown;
  provider: string | undefined;
  localChange: boolean;
  sourceChange: boolean;
  choice: Choice | undefined;
  group: "new" | "same" | "review" | "unchanged";
  signature: string;
}
export interface Selection {
  choice: Choice;
  signature: string;
}
export interface Preview {
  rows: Decision[];
  final: Units;
  baseline: Baseline;
}

export function compare(
  config: Config,
  raw: Units,
  from: Contribution,
  recorded: (Baseline & { sourceOnly?: boolean }) | undefined,
  selected: Map<string, Selection> = new Map(),
  blocked: Set<Resource> = new Set(),
  globalExtensions: ReadonlySet<string> = new Set(),
  data: Document = {},
): Preview {
  // A former source gets first-sync choices, but still owns its pre-sharing extensions.
  const previous = recorded?.sourceOnly ? undefined : recorded;
  const scope = recordedIgnore(config);
  const untracked = previous ? recordedIgnore(previous.definition) : new Set<string>();
  for (const key of untracked) if (ignored(scope, key)) untracked.delete(key);
  const local = filtered(raw, scope);
  const source = filtered(from.values, scope);
  const waiting = new Map([...(from.waiting ?? [])].filter(([k]) => !ignored(scope, k)));
  // A path may exclude a property inside an otherwise indivisible replacement value.
  const configured = new Set(listKeys(listOf(config, "remove")));
  for (const key of configured) {
    if (ancestors(key).some((parent) => source.has(parent))) remove(source, key);
  }
  groupTypes(local, source);
  const sourceHashes = digests(source);
  const localHashes = digests(local);
  const before = previous?.result ?? {};
  const upstream = previous?.upstream ?? {};
  const localChanges = new Set(differences(before, localHashes));
  const sourceChanges = new Set(differences(upstream, sourceHashes));
  const previousMask = new Set(
    previous
      ? listKeys(listOf(previous.definition, "remove")).filter((k) => !overlaps(scope, k))
      : [],
  );
  // Never let a choice for one child change the preview or the defaults of its siblings.
  const mask = new Set(configured);
  const previouslyGlobal = new Set(recorded?.globalExtensions);
  const final = new Map(local);
  const own = new Map<string, unknown>();
  const rows: Decision[] = [];
  const keys = new Set([
    ...local.keys(),
    ...source.keys(),
    ...Object.keys(before),
    ...Object.keys(upstream),
    ...mask,
    ...previousMask,
    ...waiting.keys(),
    ...previouslyGlobal,
    ...globalExtensions,
  ]);
  // Replacing a parent supersedes its old child rows.
  const active = new Set([...local.keys(), ...source.keys()]);
  for (const key of keys) {
    if (ignored(scope, key)) continue;
    if (globalExtensions.has(key)) {
      mask.delete(key);
      if (recorded?.definition.own.has(key)) own.set(key, recorded.definition.own.get(key));
      continue;
    }
    if (!active.has(key) && [...active].some((other) => within(key, other) || within(other, key)))
      continue;
    if (blocked.has(kind(key))) {
      if (previous?.definition.own.has(key)) own.set(key, previous.definition.own.get(key));
      continue;
    }
    const value = local.get(key),
      offered = source.get(key);
    const provider =
      from.by.get(key) ??
      ancestors(key)
        .map((a) => from.by.get(a))
        .find(Boolean);
    const waitingFor =
      waiting.get(key) ??
      (waiting.size
        ? [...waiting].find(([k]) => within(k, key) || within(key, k))?.[1]
        : undefined);
    const first = !previous || overlaps(untracked, key);
    const resumed = !first && previouslyGlobal.has(key);
    const localChange = !first && !resumed && localChanges.has(key);
    const sourceChange = !first && !resumed && sourceChanges.has(key);
    const ex = [...configured].find((x) => within(key, x));
    const wasExcluded = [...previousMask].some((x) => within(key, x));
    const existingOwn = recorded?.definition.own.has(key) ?? false;
    const both = local.has(key) && source.has(key);
    const same = both && localHashes[key] === sourceHashes[key];
    let group: Decision["group"] = "unchanged";
    let choice: Choice | undefined;
    const restoreOwn = resumed && existingOwn && !local.has(key);
    if (waitingFor) group = "review";
    else if (resumed) {
      const wanted = !ex && (existingOwn || source.has(key));
      if (wanted !== local.has(key) || !!ex !== wasExcluded) group = "review";
      else if (!wanted && !ex) continue;
      else choice = ex ? "delete" : existingOwn ? "override" : "inherit";
    } else if (first) {
      if (ex && !local.has(key)) choice = "delete";
      else if (ex || (both && !same)) group = "review";
      else if (both) {
        group = "same";
        choice = "override";
      } else if (source.has(key)) {
        group = "new";
        choice = "inherit";
      } else if (local.has(key)) choice = "override";
    } else if (sourceChange || localChange || !!ex !== wasExcluded) {
      if (
        !local.has(key) &&
        !ex &&
        !wasExcluded &&
        from.fresh.has(key) &&
        source.has(key) &&
        !before[key] &&
        !upstream[key]
      ) {
        group = "new";
        choice = "inherit";
      } else group = "review";
    } else choice = ex ? "delete" : existingOwn ? "override" : "inherit";
    const child = protectedChild(scope, data, key, offered);
    const preventRemove = overlaps(scope, key);
    if (child && choice === "inherit") {
      group = "review";
      choice = undefined;
    }
    const signature = fingerprint([
      child,
      preventRemove,
      localHashes[key],
      sourceHashes[key],
      provider,
      ex,
      group,
      waitingFor,
    ]);
    const pick = selected.get(key);
    const protectLocal =
      !!child || (local.has(key) && !source.has(key) && (first || existingOwn || !before[key]));
    if (
      !waitingFor &&
      pick?.signature === signature &&
      !(pick.choice === "inherit" && protectLocal) &&
      !(pick.choice === "delete" && preventRemove) &&
      (pick.choice !== "override" || local.has(key) || restoreOwn)
    ) {
      choice = pick.choice;
      if (group === "unchanged") group = "review";
    }
    rows.push({
      key,
      protectLocal,
      preventRemove,
      ...(child ? { protectedChild: child } : {}),
      restoreOwn,
      local: value,
      ...(waitingFor ? { waitingFor } : {}),
      upstream: waitingFor ? undefined : offered,
      provider,
      localChange,
      sourceChange,
      choice,
      group,
      signature,
    });
    if (!choice) {
      if (local.has(key)) own.set(key, value);
      continue;
    }
    if (choice === "delete") {
      final.delete(key);
      if (!ex) mask.add(key);
    } else {
      if (ex) {
        for (const parent of configured) {
          if (!within(key, parent)) continue;
          if (mask.delete(parent) && parent !== key) {
            for (const sibling of active) if (within(sibling, parent)) mask.add(sibling);
          }
        }
        mask.delete(key);
      }
      if (choice === "override") {
        const kept = restoreOwn ? recorded!.definition.own.get(key) : value;
        own.set(key, kept);
        if (restoreOwn) final.set(key, kept);
      } else if (offered === undefined) final.delete(key);
      else final.set(key, setting(key) ? offered : (value ?? offered));
    }
  }
  const result = digests(final);
  for (const resource of blocked) {
    for (const key of keys)
      if (kind(key) === resource && !globalExtensions.has(key) && !ignored(scope, key)) {
        if (before[key]) result[key] = before[key]!;
        else delete result[key];
        if (upstream[key]) sourceHashes[key] = upstream[key]!;
        else delete sourceHashes[key];
      }
  }
  return {
    rows,
    final,
    baseline: {
      definition: withList(definition(config, own), "remove", asList(mask)),
      globalExtensions: [...globalExtensions].filter((id) => !scope.has(id)).sort(),
      installed: previous?.installed.filter((id) => !scope.has(id)) ?? [],
      result,
      upstream: sourceHashes,
    },
  };
}
