import {
  applyEdits,
  createScanner,
  getNodeValue,
  modify,
  parseTree,
  visit,
  printParseErrorCode,
  type Edit as TextEdit,
  type Node,
  type ParseError,
} from "jsonc-parser";

import { isExtension } from "./identifiers.js";
export { isExtension, extensionId } from "./identifiers.js";

export type Document = Record<string, unknown>;
export type Reference = { profile: string } | { id: string } | { builtin: "default" };
export type Source = Reference & { settings: boolean; extensions: boolean };
export type SettingPath = string | string[];
export type ItemList = { settings: SettingPath[]; extensions: string[] };
type ResourceOptions<T> = { ignore: T[]; remove: T[] };
export type Controls = {
  settings: ResourceOptions<SettingPath> & { override: Document };
  extensions: ResourceOptions<string> & { install: string[] };
};
export type Config = Controls & { id: string; root: boolean; sources: Source[] };
export type Strategy = "replace" | "shallow" | "deep";
export type Rule = Strategy | { strategy: Strategy; children?: Record<string, Rule> };
export type Rules = Record<string, Rule>;
export const prefix = "profileCombination.";
export const language = (s: string) => /^(\[[^\]]+\])+$/.test(s);
export const settingName = (path: string[]) => path[language(path[0]!) ? 1 : 0];
export const sharedKey = "workbench.settings.applyToAllProfiles";

export function object(value: unknown): value is Document {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function reason(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected error";
}
function fields(v: unknown, names: string[], where: string): asserts v is Document {
  check(object(v) && Object.keys(v).every((k) => names.includes(k)), "Invalid " + where);
}
function label(v: unknown): v is string {
  return typeof v === "string" && !!v.trim() && v === v.trim() && !/[\r\n\0]/.test(v);
}
export function refKey(ref: Reference) {
  if ("builtin" in ref) return "builtin:default";
  return "id" in ref ? "id:" + ref.id : "profile:" + ref.profile;
}
export type Issue = (path: (string | number)[], message: string) => void;
const reject: Issue = (_, message) => {
  throw new Error(message);
};

// Sync stops on the first invalid input. A read-only inspection can instead
// collect independent errors and retain valid references for graph checks.
export function config(v: unknown, report: Issue = reject): Config {
  fields(v, ["root", "id", "sources", "settings", "extensions"], "profile configuration");
  const { id = "", sources = [], root = false } = v;
  if (typeof root !== "boolean") report(["root"], "Expected true or false.");
  const result: Config = {
    root: root === true,
    id: "",
    sources: [],
    ...resources(v, false, report),
  };
  if (id === "" || label(id)) result.id = id;
  else report(["id"], "Use a non-empty custom ID without leading or trailing spaces.");
  if (!Array.isArray(sources)) report(["sources"], "Expected a list of sources.");
  else
    sources.forEach((source: unknown, index) => {
      const path = ["sources", index];
      if (!object(source)) return report(path, "Expected a source object.");
      const refs = ["id", "profile", "builtin"];
      const switches = ["settings", "extensions"];
      for (const key of Object.keys(source)) {
        if (!refs.includes(key) && !switches.includes(key))
          report(
            [...path, key],
            "Unknown source field. Use a reference and both resource switches.",
          );
      }
      const keys = refs.filter((k) => Object.hasOwn(source, k));
      const valid =
        keys.length === 1 &&
        ("builtin" in source ? source.builtin === "default" : label(source.id ?? source.profile));
      if (!valid)
        report(
          keys.length === 1 ? [...path, keys[0]!] : path,
          "Use exactly one of profile, id or builtin (default) per source.",
        );
      for (const key of switches)
        if (typeof source[key] !== "boolean")
          report([...path, key], "Set " + key + " to true or false.");
      if (source.settings === false && source.extensions === false)
        report(path, "Enable settings, extensions or both for this source.");
      if (valid) result.sources.push(source as Source);
    });

  if (result.root) {
    const disallowed: [string[], number][] = [
      [["sources"], result.sources.length],
      [["settings", "override"], Object.keys(result.settings.override).length],
      [["extensions", "install"], result.extensions.install.length],
      [["settings", "remove"], result.settings.remove.length],
      [["extensions", "remove"], result.extensions.remove.length],
    ];
    for (const [path, count] of disallowed)
      if (count)
        report(
          path,
          "A root profile cannot declare " + path.join(".") + ". Clear the list or turn off root.",
        );
  }
  return result;
}

export const resourceNames = ["settings", "extensions"] as const;
export const globalKeys: string[] = resourceNames.map((k) => prefix + "global." + k);

export function listOf(controls: Controls, field: "ignore" | "remove"): ItemList {
  return { settings: controls.settings[field], extensions: controls.extensions[field] };
}

export function withList<T extends Controls>(
  controls: T,
  field: "ignore" | "remove",
  items: ItemList,
): T {
  return {
    ...controls,
    settings: { ...controls.settings, [field]: items.settings },
    extensions: { ...controls.extensions, [field]: items.extensions },
  };
}

function resources(input: Document, global: boolean, report: Issue) {
  const result: Controls = {
    settings: { override: {}, ignore: [], remove: [] },
    extensions: { install: [], ignore: [], remove: [] },
  };
  for (const name of resourceNames) {
    const key = global ? "global." + name : name;
    const options = input[key];
    if (options === undefined) continue;
    if (!object(options)) {
      report([key], "Expected a resource options object.");
      continue;
    }
    for (const [field, items] of Object.entries(options)) {
      const path = [key, field];
      if (global && name === "settings" && field === "mergeRules") continue;
      if (!global && name === "settings" && field === "override") {
        if (!object(items)) report(path, "Expected an object of local setting values.");
        else result.settings.override = items;
        continue;
      }
      if (!global && name === "extensions" && field === "install") {
        if (!Array.isArray(items)) report(path, "Expected a list of extension IDs.");
        else
          items.forEach((item: unknown, index) => {
            if (!isExtension(item))
              report([...path, index], "Use an extension ID in publisher.name format.");
            else if (result.extensions.install.includes(item.toLowerCase()))
              report([...path, index], "Duplicate install requirement.");
            else result.extensions.install.push(item.toLowerCase());
          });
        continue;
      }
      if (field !== "ignore" && (global || field !== "remove")) {
        report(path, "Unknown " + key + " option: " + field + ".");
      } else if (!Array.isArray(items)) report(path, "Expected a list of items.");
      else
        items.forEach((item: unknown, index) => {
          if (name === "extensions") {
            if (isExtension(item)) result.extensions[field].push(item.toLowerCase());
            else report([...path, index], "Use an extension ID in publisher.name format.");
          } else if (
            label(item) ||
            (Array.isArray(item) &&
              item.length > 0 &&
              item.every((s) => typeof s === "string" && s.length > 0))
          ) {
            const name = typeof item === "string" ? item : settingName(item);
            if (name && controlKey(name))
              report(
                [...path, index],
                "Profile Combination controls cannot be ignored or removed.",
              );
            else result.settings[field].push(item);
          } else
            report([...path, index], "Use a setting name or a non-empty path of literal keys.");
        });
    }
  }
  return result;
}

export const controlNames = new Set(
  ["id", "root", "sources", "settings", "extensions", "global.settings", "global.extensions"].map(
    (k) => prefix + k,
  ),
);
export const controlKey = (name: string) => name.toLowerCase().startsWith(prefix.toLowerCase());

// Editor preferences and legacy sync data belong to neither the definition
// nor the user's inheritable settings. Preserve them on Stop managing.
const legacyKey = prefix + "state";
export const languageServiceKey = prefix + "enableLanguageService";
export const managedControl = (name: string) =>
  name !== legacyKey && name !== languageServiceKey && controlKey(name);

// Probe keys even in malformed JSONC. A comment or string mentioning the extension
// is never authorization to manage the profile that contains it.
export function configured(text: string | undefined) {
  if (text === undefined) return false;
  let found = false;
  visit(
    text.replace(/^\uFEFF/, ""),
    {
      onObjectProperty(name, _offset, _length, _line, _column, path) {
        if (!path().length && managedControl(name)) found = true;
      },
    },
    { allowTrailingComma: true },
  );
  return found;
}

export function fromSettings(settings: Document, report?: Issue, builtin = false): Config {
  const parsed = config(
    {
      root: builtin ? undefined : settings[prefix + "root"],
      id: builtin ? undefined : settings[prefix + "id"],
      sources: builtin ? undefined : settings[prefix + "sources"],
      settings: settings[prefix + "settings"],
      extensions: settings[prefix + "extensions"],
    },
    report,
  );
  if (builtin) {
    parsed.settings.override = {};
    parsed.extensions.install = [];
    parsed.settings.remove = [];
    parsed.extensions.remove = [];
  }
  return parsed;
}

export function globalConfig(data: Document, report: Issue = reject) {
  const settings = data[prefix + "global.settings"];
  const controls = resources(
    { "global.settings": settings, "global.extensions": data[prefix + "global.extensions"] },
    true,
    report,
  );
  return {
    globalIgnore: listOf(controls, "ignore"),
    rules:
      object(settings) && settings.mergeRules !== undefined
        ? rules(settings.mergeRules, (path, msg) =>
            report(["global.settings", "mergeRules", ...path], msg),
          )
        : {},
  };
}

export function rules(value: unknown, report?: Issue): Rules {
  let valid = true;
  function invalid(path: string[], message: string) {
    if (!report) throw new Error(message);
    valid = false;
    report(path, message);
  }
  function visit(input: unknown, path: string[]) {
    if (!object(input) || path.length >= 100) {
      invalid(path, "Expected a merge rules object with fewer than 50 levels.");
      return;
    }
    for (const [name, v] of Object.entries(input)) {
      const here = [...path, name];
      if (object(v)) {
        for (const key of Object.keys(v))
          if (key !== "strategy" && key !== "children")
            invalid([...here, key], "Unknown merge rule field. Use strategy or children.");
        if (v.children !== undefined) visit(v.children, [...here, "children"]);
      }
      const s = object(v) ? v.strategy : v;
      if (s !== "replace" && s !== "shallow" && s !== "deep")
        invalid(
          object(v) && s !== undefined ? [...here, "strategy"] : here,
          "Choose a merge strategy of replace, shallow or deep.",
        );
    }
  }
  visit(value, []);
  return valid ? (value as Rules) : {};
}

export type TextSpan = { offset: number; length: number };
type ParseIssue = (span: TextSpan, message: string) => void;

function validateTree(node: Node, report: ParseIssue, depth = 0) {
  if (depth >= 128) {
    report(node, "JSON nesting is too deep.");
    return;
  }
  if (node.type === "object") {
    const unique = new Set<string>();
    for (const member of node.children ?? []) {
      const token = member.children![0]!;
      const key = token.value as string;
      if (unique.has(key)) report(token, "Duplicate JSON key: " + key);
      unique.add(key);
    }
  }
  if (node.type === "number" && !Number.isFinite(node.value))
    report(node, "Non-finite JSON number.");
  for (const child of node.children ?? []) validateTree(child, report, depth + 1);
}

// Positions use the text as displayed by VS Code, without a leading BOM.
export function jsonTree(text: string, report: ParseIssue) {
  const errors: ParseError[] = [];
  const tree = parseTree(text.replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true });
  for (const e of errors) {
    const problem = printParseErrorCode(e.error)
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase();
    report(e, "Invalid JSONC. " + problem[0]!.toUpperCase() + problem.slice(1) + ".");
  }
  if (errors.length || !tree) return;
  let valid = true;
  validateTree(tree, (span, message) => {
    valid = false;
    report(span, message);
  });
  return valid ? tree : undefined;
}

export function settingsTree(text: string, report: ParseIssue) {
  const tree = jsonTree(text, report);
  if (!tree || tree.type === "object") return tree;
  report(tree, "Expected a JSONC object in settings.json.");
}

export function checkedTree(text: string) {
  return settingsTree(text, (_, message) => {
    throw new Error(message);
  })!;
}

export function parseSettings(text: string): Document {
  return getNodeValue(checkedTree(text)) as Document;
}

export function indentOf(text: string) {
  return text.match(/^([ \t]+)"/m)?.[1] ?? "  ";
}
export function lineIndent(text: string, offset: number) {
  return /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", offset - 1) + 1))![0];
}

// Append at the closing brace so an end-of-line comment stays with its setting.
export function appendProperty(text: string, root: Node, key: string, value: string) {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const close = bom + root.offset + root.length - 1;
  const line = text.lastIndexOf("\n", close - 1) + 1;
  const multiline = !text.slice(line, close).trim();
  const edits: TextEdit[] = [];
  const last = root.children?.at(-1);
  let trailing = false;
  if (last) {
    const offset = bom + last.offset + last.length;
    const scanner = createScanner(text, true);
    scanner.setPosition(offset);
    scanner.scan();
    trailing = text[scanner.getTokenOffset()] === ",";
    if (!trailing) edits.push({ offset, length: 0, content: "," });
  }
  const base = lineIndent(text, bom + root.offset);
  const indent = base + indentOf(text);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const field = JSON.stringify(key) + ": " + value + (trailing ? "," : "");
  edits.push({
    offset: multiline ? line : close,
    length: 0,
    content: multiline
      ? indent + field + eol
      : field.includes("\n")
        ? eol + indent + field + eol + base
        : field,
  });
  return applyEdits(text, edits);
}

export function withRole(text: string, role: "root" | "target") {
  const result = appendProperty(
    text,
    checkedTree(text),
    prefix + (role === "root" ? "root" : "sources"),
    role === "root" ? "true" : "[]",
  );
  parseSettings(result);
  return result;
}

// Removing a property with modify() can consume comments on adjacent settings.
// Cut only the top-level control tokens and their separators, leaving JSONC trivia intact.
export function withoutControls(text: string) {
  const members = checkedTree(text).children ?? [];
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = text.slice(bom.length);
  const scanner = createScanner(body, true);
  const edits: TextEdit[] = [];
  // Keep a separator before any remaining sibling, or a pre-existing trailing comma.
  let keepComma = false;
  for (let i = members.length - 1; i >= 0; i--) {
    const member = members[i]!;
    let offset = member.offset;
    let end = offset + member.length;
    scanner.setPosition(end);
    scanner.scan();
    const comma = body[scanner.getTokenOffset()] === ",";
    if (i === members.length - 1) keepComma = comma;
    if (!managedControl(member.children![0]!.value as string)) {
      if (comma && !keepComma)
        edits.push({ offset: scanner.getTokenOffset(), length: 1, content: "" });
      keepComma = true;
      continue;
    }
    if (comma) end = scanner.getPosition();
    // Keep comments even inside a removed control or immediately before its comma.
    scanner.setPosition(offset);
    let content = "";
    while (scanner.getPosition() < end) {
      const start = scanner.getPosition();
      scanner.scan();
      const gap = body.slice(start, scanner.getTokenOffset());
      if (gap.includes("/")) content += gap;
    }
    const line = body.lastIndexOf("\n", offset - 1) + 1;
    const newline = /^[ \t]*\r?\n/.exec(body.slice(end));
    if (!content && newline && !body.slice(line, offset).trim()) {
      offset = line;
      end += newline[0].length;
    }
    edits.push({ offset, length: end - offset, content });
  }
  return bom + applyEdits(body, edits);
}

export type Edit = { path: string[]; value: unknown };
export function patch(text: string, edits: Edit[]): string {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  let body = text.slice(bom.length);
  // modify() can reformat neighboring properties on the same line. Retain
  // the old field as a slice of JSONC, without interpreting its contents.
  const legacyField = (tree: Node) =>
    tree.children?.find((member) => member.children?.[0]?.value === legacyKey);
  const original = edits.length ? legacyField(checkedTree(body)) : undefined;
  const indent = indentOf(body);
  const formattingOptions = {
    insertSpaces: !indent.includes("\t"),
    tabSize: indent.length,
    eol: text.includes("\r\n") ? "\r\n" : "\n",
  };
  for (const { path, value } of edits) {
    body = applyEdits(body, modify(body, path, value, { formattingOptions }));
  }
  const tree = checkedTree(body);
  if (original) {
    const current = legacyField(tree);
    check(current, "Could not preserve a legacy settings field.");
    const start = bom.length + original.offset;
    body =
      body.slice(0, current.offset) +
      text.slice(start, start + original.length) +
      body.slice(current.offset + current.length);
  }
  return bom + body;
}
