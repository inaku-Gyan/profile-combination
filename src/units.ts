import { isDeepStrictEqual } from "node:util";
import {
  object,
  prefix,
  type Document,
  type Edit,
  type ItemList,
  type Rule,
  type Rules,
} from "./config.js";
import { fingerprint, setting, type Units } from "./graph.js";

const shallow = new Set([
  "files.exclude",
  "files.associations",
  "files.watcherExclude",
  "search.exclude",
  "editor.codeActionsOnSave",
  "notebook.codeActionsOnSave",
  ...["linux", "osx", "windows"].map((os) => "terminal.integrated.profiles." + os),
]);
function ruleFor(name: string, rules: Rules): Rule {
  if (Object.hasOwn(rules, name)) return rules[name]!;
  if (name === "workbench.colorCustomizations") return "deep";
  return shallow.has(name) ? "shallow" : "replace";
}
export const language = (s: string) => /^(\[[^\]]+\])+$/.test(s);
export const pathOf = (key: string) => JSON.parse(key) as string[];
export const unit = (path: string | string[]) =>
  JSON.stringify(typeof path === "string" ? [path] : path);
export const showKey = (key: string) => (setting(key) ? pathOf(key).join(" › ") : key);
export function managed(path: string[], shared: Set<string>) {
  const name = path[language(path[0]!) ? 1 : 0];
  return (
    name !== undefined && !name.startsWith(prefix) && !shared.has(name) && !shared.has(path[0]!)
  );
}
function strategyOf(rule: Rule) {
  return typeof rule === "string" ? rule : rule.strategy;
}
function childRule(rule: Rule, key: string): Rule {
  const children = typeof rule === "object" ? rule.children : undefined;
  if (children && Object.hasOwn(children, key)) return children[key]!;
  return strategyOf(rule) === "deep" ? "deep" : "replace";
}

export function valueAt(data: Document, path: string[]) {
  return path.reduce<unknown>(
    (value, k) => (object(value) && Object.hasOwn(value, k) ? value[k] : undefined),
    data,
  );
}

// Use the very same rule traversal as the value splitter, even for missing keys.
export function independent(path: string[], rules: Rules, data: Document) {
  const start = language(path[0]!) ? 1 : 0;
  const name = path[start];
  if (name === undefined) return false;
  let rule = ruleFor(name, rules);
  let value = valueAt(data, path.slice(0, start + 1));
  for (const k of path.slice(start + 1)) {
    if (strategyOf(rule) === "replace" || Array.isArray(value)) return false;
    rule = childRule(rule, k);
    value = object(value) && Object.hasOwn(value, k) ? value[k] : undefined;
  }
  return true;
}

export function settings(
  data: Document,
  rules: Rules,
  shared: Set<string>,
  skipped: string[] = [],
): Units {
  const result: Units = new Map();
  function visit(path: string[], value: unknown, rule: Rule) {
    const strategy = strategyOf(rule);
    if (!object(value) || strategy === "replace" || !Object.keys(value).length) {
      result.set(unit(path), value);
      return;
    }
    for (const [k, v] of Object.entries(value)) visit([...path, k], v, childRule(rule, k));
  }
  function add(path: string[], key: string, value: unknown) {
    if (managed(path, shared)) visit(path, value, ruleFor(key, rules));
    else if (!key.startsWith(prefix))
      skipped.push(showKey(unit(path)) + " is shared or out of scope.");
  }
  for (const [key, value] of Object.entries(data)) {
    if (language(key) && object(value)) {
      for (const [name, v] of Object.entries(value)) add([key, name], name, v);
    } else add([key], key, value);
  }
  return result;
}
export function listKeys(items: ItemList): string[] {
  return [...items.settings.map(unit), ...items.extensions];
}
export function asList(keys: Iterable<string>): ItemList {
  const result: ItemList = { settings: [], extensions: [] };
  for (const key of keys) {
    if (setting(key)) {
      const path = pathOf(key);
      result.settings.push(path.length === 1 ? path[0]! : path);
    } else result.extensions.push(key);
  }
  return result;
}

export const within = (key: string, parent: string) =>
  key === parent || (setting(parent) && key.startsWith(parent.slice(0, -1) + ","));

export function ancestors(key: string) {
  if (!setting(key)) return [];
  const path = pathOf(key);
  return path.slice(1).map((_, index) => unit(path.slice(0, index + 1)));
}

// Write own data properties even for literal keys such as "constructor".
function assign(data: Document, path: string[], value: unknown) {
  let node = data;
  for (const k of path.slice(0, -1)) {
    if (!Object.hasOwn(node, k) || !object(node[k]))
      Object.defineProperty(node, k, {
        enumerable: true,
        configurable: true,
        writable: true,
        value: {},
      });
    node = node[k] as Document;
  }
  const k = path.at(-1)!;
  if (value === undefined) delete node[k];
  else
    Object.defineProperty(node, k, { enumerable: true, configurable: true, writable: true, value });
}
export function remove(units: Units, key: string) {
  for (const existing of units.keys()) if (within(existing, key)) units.delete(existing);
  for (const parent of ancestors(key)) {
    const value = units.get(parent);
    if (!object(value)) continue;
    const copy = structuredClone(value);
    const relative = pathOf(key).slice(pathOf(parent).length);
    let node: unknown = copy;
    for (const k of relative.slice(0, -1))
      node = object(node) && Object.hasOwn(node, k) ? node[k] : undefined;
    if (object(node)) delete node[relative.at(-1)!];
    units.set(parent, copy);
  }
}

export function overlay(units: Units, key: string, value: unknown) {
  for (const parent of ancestors(key)) units.delete(parent);
  if (setting(key))
    for (const existing of units.keys()) if (within(existing, key)) units.delete(existing);
  units.set(key, value);
}

// Group both sides at the replacing value when one side changed type.
export function groupTypes(a: Units, b: Units) {
  for (const [units, other] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const key of units.keys()) {
      for (const parent of ancestors(key)) {
        if (!other.has(parent)) continue;
        const nested: Document = {};
        for (const [k, v] of units)
          if (within(k, parent)) {
            assign(nested, pathOf(k).slice(pathOf(parent).length), v);
            units.delete(k);
          }
        units.set(parent, nested);
        break;
      }
    }
  }
}

function groupSettings(values: Units) {
  const grouped: Document = {};
  for (const [key, value] of values) if (setting(key)) assign(grouped, pathOf(key), value);
  return grouped;
}

// An application-wide merge rule can change the units without any edits to a profile.
export function settingContent(values: Units) {
  return fingerprint(groupSettings(values));
}

// Persisted definitions may use a different granularity than the current rules.
export function regroup(values: Units, rules: Rules): Units {
  const result = settings(groupSettings(values), rules, new Set());
  for (const [key, value] of values) if (!setting(key)) result.set(key, value);
  return result;
}

export function settingsEdits(data: Document, before: Units, after: Units) {
  const edits: Edit[] = [];
  const keys = new Set([...before.keys(), ...after.keys()].filter(setting));
  const roots = new Map<string, Document>();
  for (const key of keys) {
    if (isDeepStrictEqual(before.get(key), after.get(key))) continue;
    const path = pathOf(key);
    const root = path[0]!;
    if (!roots.has(root))
      roots.set(root, Object.hasOwn(data, root) ? { [root]: structuredClone(data[root]) } : {});
  }
  for (const key of before.keys()) {
    if (!setting(key) || after.has(key)) continue;
    const path = pathOf(key);
    const copy = roots.get(path[0]!);
    if (!copy) continue;
    assign(copy, path, undefined);
    for (let i = path.length - 1; i > 0; i--) {
      const parent = path.slice(0, i);
      const obj = parent.reduce<unknown>((v, k) => (object(v) ? v[k] : undefined), copy);
      if (object(obj) && !Object.keys(obj).length) assign(copy, parent, undefined);
    }
  }
  for (const [key, value] of after) {
    if (!setting(key)) continue;
    const path = pathOf(key);
    const copy = roots.get(path[0]!);
    if (copy) assign(copy, path, value);
  }
  function diff(path: string[], old: unknown, value: unknown) {
    if (isDeepStrictEqual(old, value)) return;
    if (object(old) && object(value)) {
      for (const k of new Set([...Object.keys(old), ...Object.keys(value)])) {
        diff(
          [...path, k],
          Object.hasOwn(old, k) ? old[k] : undefined,
          Object.hasOwn(value, k) ? value[k] : undefined,
        );
      }
    } else edits.push({ path, value });
  }
  for (const [root, copy] of roots)
    diff(
      [root],
      Object.hasOwn(data, root) ? data[root] : undefined,
      Object.hasOwn(copy, root) ? copy[root] : undefined,
    );
  return edits;
}
