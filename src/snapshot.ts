import { join } from "node:path";
import { check, object, reason, withList } from "./config.js";
import { extensionValues, inventory, type Inventory, type Runner } from "./extensions.js";
import { effectiveIgnore, filtered, ruleIssues, type RuleIssue } from "./ignore.js";
import { definition } from "./merge.js";
import { digests, fingerprint, type Bindings, type Units } from "./graph.js";
import { builtIn, discover, readOptional, type Catalog, type Profile } from "./profiles.js";
import { decode, type State } from "./state.js";
import { asList, settings, settingContent } from "./units.js";

export interface Environment {
  user: string;
  storage: string;
  extensions?: string | undefined;
  application?: string[] | undefined;
  run?: Runner | undefined;
  dirty?: (path: string) => boolean;
}
export interface Local {
  p: Profile;
  raw: Units;
  ignore: Set<string>;
  issues: RuleIssue[];
  state: State | undefined;
  installed: Inventory;
  extensionIssue: string;
  skipped: string[];
}
export interface Snapshot {
  env: Environment;
  globalExtensions: Set<string>;
  catalog: Catalog;
  items: Map<string, Local>;
  bindings: Bindings;
}
export function bindingPath(env: Environment) {
  return join(env.storage, "bindings.json");
}
export function fileOf(p: Profile) {
  return join(p.dir, "settings.json");
}
export function eligible(item: Local) {
  const { p, state } = item;
  return (
    p.id !== builtIn &&
    !p.sharedSettings &&
    !!(
      p.config.sources.length ||
      (state &&
        !state.sourceOnly &&
        (state.definition.sources.length || Object.keys(state.upstream).length))
    )
  );
}
export function stamp(item: Local) {
  return fingerprint([
    item.p.name,
    item.p.dir,
    item.p.sharedSettings,
    item.p.sharedExtensions,
    item.p.problems,
    item.p.text,
    item.extensionIssue,
    [...item.installed],
  ]);
}

export async function readBindings(env: Environment): Promise<Bindings> {
  const bindings: unknown = JSON.parse((await readOptional(bindingPath(env))) ?? "{}");
  check(
    object(bindings) && Object.values(bindings).every((id) => typeof id === "string"),
    "Invalid local profile bindings.",
  );
  return bindings as Bindings;
}

export async function snapshot(env: Environment): Promise<Snapshot> {
  return readSnapshot(env, await discover(env.user, env.application), await readBindings(env));
}

export async function readSnapshot(
  env: Environment,
  catalog: Catalog,
  bindings: Bindings,
): Promise<Snapshot> {
  const items = new Map<string, Local>();
  const global: Inventory = new Map();
  let globalIssue = "";
  for (const p of catalog.profiles.values()) {
    const skipped: string[] = [];
    const raw = settings(p.data, catalog.rules, catalog.shared, skipped);
    let state: State | undefined;
    try {
      if (p.id !== builtIn && !p.sharedSettings) state = decode(p.data);
    } catch (e) {
      p.uncertainScope = true;
      p.problems.push(reason(e));
    }
    if (
      p.text === undefined &&
      !p.sharedSettings &&
      Object.keys(bindings).some((key) => key.startsWith("[" + JSON.stringify(p.id) + ","))
    ) {
      p.uncertainScope = true;
      p.problems.push("Previously bound settings.json is missing. Restore the file first.");
    }
    const item: Local = {
      p,
      ignore: effectiveIgnore(catalog, p),
      issues: [],
      state,
      skipped,
      raw,
      installed: new Map(),
      extensionIssue: "",
    };
    items.set(p.id, item);
    if (env.dirty?.(fileOf(p)))
      p.problems.push("Save or discard pending user settings edits first.");
    try {
      check(env.extensions, "Cannot locate the local extensions directory.");
      check(!globalIssue, globalIssue);
      if (p.sharedExtensions) item.installed = global;
      else {
        const list = await inventory(env.extensions, p.id === builtIn ? env.extensions : p.dir);
        // A newly created independent profile can have no manifest before its first install.
        check(
          list ||
            (p.id !== builtIn && !Object.keys(state?.result ?? {}).some((k) => !k.startsWith("["))),
          "Cannot verify the installed extensions list for " + p.name + ".",
        );
        item.installed = list ?? new Map();
        if (p.id === builtIn) for (const [k, v] of item.installed) global.set(k, v);
      }
      for (const [k, v] of extensionValues(item.installed, global, skipped)) raw.set(k, v);
    } catch (e) {
      item.extensionIssue =
        e instanceof SyntaxError
          ? "Cannot parse the installed extensions list for " + p.name + "."
          : reason(e);
      if (p.id === builtIn) globalIssue = item.extensionIssue;
    }
  }
  const globalExtensions = new Set(
    [...global.values()].filter((e) => e.applicationScoped).map((e) => e.id),
  );
  for (const item of items.values()) {
    // Rules for ordinary extensions resume once VS Code stops managing this ID globally.
    for (const id of globalExtensions) item.ignore.delete(id);
    item.issues = ruleIssues(catalog, item.p, globalExtensions);
    item.raw = filtered(item.raw, item.ignore);
  }
  return { env, catalog, items, bindings, globalExtensions };
}

export function sourceUpdate(snap: Snapshot, id: string) {
  const item = snap.items.get(id)!;
  const old = item.state;
  if (item.extensionIssue && old?.tracksExtensions) return;
  const next = sourceState(item, snap.globalExtensions);
  if (old && sourceSignature(old) === sourceSignature(next)) return;
  return next;
}

function sourceSignature(state: State) {
  const { own, sources, settings, extensions } = state.definition;
  return fingerprint({
    own: Object.fromEntries(own),
    sources,
    settings,
    extensions,
    globalExtensions: state.globalExtensions,
    tracksExtensions: state.tracksExtensions,
    result: state.result,
  });
}

function sourceState(item: Local, globalExtensions: ReadonlySet<string>): State {
  const { p, raw } = item;
  const own = new Map(raw);
  const previous = item.state?.definition.own;
  for (const id of globalExtensions) if (previous?.has(id)) own.set(id, previous.get(id));
  return {
    globalExtensions: [...globalExtensions].sort(),
    definition: definition(withList(p.config, "ignore", asList(item.ignore)), own),
    content: settingContent(raw),
    tracksExtensions: !item.extensionIssue && !p.sharedExtensions,
    result: digests(raw),
    installed: [],
    upstream: {},
    observed: {},
    sourceOnly: true,
  };
}
