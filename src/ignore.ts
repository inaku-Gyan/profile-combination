import { listOf, object, prefix, type Controls, type Document, type ItemList } from "./config.js";
import { setting, type Units } from "./graph.js";
import { builtIn, type Catalog, type Profile } from "./profiles.js";
import {
  settings,
  managed,
  language,
  ancestors,
  independent,
  listKeys,
  pathOf,
  showKey,
  unit,
  valueAt,
  within,
} from "./units.js";

export function sharedIgnore(catalog: Catalog, p: Profile): ItemList {
  const base = catalog.profiles.get(builtIn)!.config;
  return {
    settings: p.sharedSettings ? base.settings.ignore : [],
    extensions: p.sharedExtensions ? base.extensions.ignore : [],
  };
}
export function effectiveIgnore(catalog: Catalog, p: Profile) {
  return new Set([
    ...listKeys(catalog.globalIgnore),
    ...listKeys(sharedIgnore(catalog, p)),
    ...listKeys(listOf(p.config, "ignore")),
  ]);
}
export function ignored(keys: ReadonlySet<string>, key: string) {
  return keys.has(key) || (keys.size > 0 && ancestors(key).some((parent) => keys.has(parent)));
}
export function overlaps(keys: ReadonlySet<string>, key: string) {
  return ignored(keys, key) || (setting(key) && [...keys].some((child) => within(child, key)));
}

export function recordedIgnore(controls: Controls) {
  return new Set(listKeys(listOf(controls, "ignore")));
}

// Empty containers left after an ignored edit should not appear as new values.
export function filtered(values: Units, keys: ReadonlySet<string>): Units {
  const result: Units = new Map();
  for (const [key, value] of values) {
    if (ignored(keys, key)) continue;
    if (object(value) && !Object.keys(value).length && overlaps(keys, key)) continue;
    result.set(key, value);
  }
  return result;
}

// An indivisible upstream value would overwrite the entire branch. A new
// array would also leave the saved path inside an indivisible value.
export function protectedChild(
  keys: ReadonlySet<string>,
  data: Document,
  key: string,
  value: unknown,
) {
  if (!setting(key) || value === undefined || object(value)) return;
  for (const path of keys) {
    if (
      path !== key &&
      within(path, key) &&
      (Array.isArray(value) || valueAt(data, pathOf(path)) !== undefined)
    )
      return showKey(path);
  }
}

// Recovery cannot split a previously ignored child out of a now atomic
// setting. Preserve the current merge unit until the next successful sync.
export function recoveryScope(
  catalog: Catalog,
  p: Profile,
  current: ReadonlySet<string>,
  previous: Controls,
) {
  const scope = new Set(current);
  for (const key of recordedIgnore(previous)) {
    if (!setting(key)) {
      scope.add(key);
      continue;
    }
    const path = pathOf(key);
    while (path.length > 1 && !independent(path, catalog.rules, p.data)) path.pop();
    scope.add(unit(path));
  }
  return scope;
}

// Narrow a saved parent removal to the siblings that are still managed.
export function recoveryRemovals(
  previous: Controls,
  scope: ReadonlySet<string>,
  known: Iterable<string>,
) {
  const result = new Set<string>();
  for (const key of listKeys(listOf(previous, "remove"))) {
    if (!overlaps(scope, key)) result.add(key);
    else if (!ignored(scope, key)) {
      for (const sibling of known)
        if (within(sibling, key) && !overlaps(scope, sibling)) result.add(sibling);
    }
  }
  return result;
}

export interface RuleIssue {
  name: string;
  field: "ignore" | "remove" | "override" | "install";
  key: string;
  message: string;
}
export function ruleIssues(
  catalog: Catalog,
  p: Profile,
  globalExtensions: ReadonlySet<string>,
): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const scope = effectiveIgnore(catalog, p);
  const global = new Set(catalog.globalIgnore.settings.map(unit));
  for (const key of scope) {
    if (!setting(key) || independent(pathOf(key), catalog.rules, p.data)) continue;
    // A common rule can be valid in Default but point inside an array in another profile.
    if (p.id !== builtIn && global.has(key) && !independent(pathOf(key), catalog.rules, {}))
      continue;
    issues.push({
      name: prefix + (global.has(key) ? "global.settings" : "settings"),
      field: "ignore",
      key,
      message:
        showKey(key) +
        " cannot be ignored separately in " +
        p.name +
        ". Check mergeRules or ignore the whole parent. Arrays are indivisible.",
    });
  }
  for (const key of listKeys(listOf(p.config, "remove"))) {
    const name = prefix + (setting(key) ? "settings" : "extensions");
    if (globalExtensions.has(key))
      issues.push({
        name,
        field: "remove",
        key,
        message:
          key +
          " applies to all profiles. Remove the ID from the remove list or turn off global sharing in VS Code.",
      });
    if (overlaps(scope, key))
      issues.push({
        name,
        field: "remove",
        key,
        message: showKey(key) + " overlaps an ignore rule. Remove one of the overlapping rules.",
      });
  }
  const removed = new Set(listKeys(listOf(p.config, "remove")));
  const declared = settings(p.config.settings.override, catalog.rules, new Set());
  for (const [k, v] of Object.entries(p.config.settings.override)) {
    const paths = language(k) && object(v) ? Object.keys(v).map((child) => [k, child]) : [[k]];
    for (const path of paths)
      if (!managed(path, catalog.shared))
        issues.push({
          name: prefix + "settings",
          field: "override",
          key: unit(path),
          message: "Cannot override a shared or reserved setting: " + showKey(unit(path)) + ".",
        });
  }
  for (const key of [...declared.keys(), ...p.config.extensions.install]) {
    if (overlaps(scope, key) || overlaps(removed, key)) {
      const isSetting = setting(key);
      issues.push({
        name: prefix + (isSetting ? "settings" : "extensions"),
        field: isSetting ? "override" : "install",
        key,
        message: showKey(key) + " overlaps an ignore or remove rule. Keep only one declaration.",
      });
    }
  }
  return issues;
}
