import {
  applyEdits,
  getNodeValue,
  modify,
  parseTree,
  type Node,
  type ParseError,
} from "jsonc-parser";

export type Document = Record<string, unknown>;
export type Reference = { profile: string } | { id: string } | { builtin: "default" };
export type Source = Reference & { settings: boolean; extensions: boolean };
export type Exclusions = { settings: (string | string[])[]; extensions: string[] };
export type Config = { id: string; sources: Source[]; exclude: Exclusions };
export type Strategy = "replace" | "shallow" | "deep";
export type Rule = Strategy | { strategy: Strategy; children?: Record<string, Rule> };
export type Rules = Record<string, Rule>;
export const prefix = "profileCombination.";
export const sharedKey = "workbench.settings.applyToAllProfiles";
export const extensionId = "inaku-gyan.profile-combination";
export const isExtension = (s: unknown): s is string =>
  typeof s === "string" && /^[a-z\d][\w-]*\.[a-z\d][\w-]*$/i.test(s);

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
function source(v: unknown): Source {
  fields(v, ["id", "profile", "builtin", "settings", "extensions"], "source fields");
  const keys = ["id", "profile", "builtin"].filter((k) => Object.hasOwn(v, k));
  check(
    keys.length === 1 && ("builtin" in v ? v.builtin === "default" : label(v.id ?? v.profile)),
    "Use exactly one of profile, id or builtin (default) per source.",
  );
  check(
    typeof v.settings === "boolean" &&
      typeof v.extensions === "boolean" &&
      (v.settings || v.extensions),
    "Specify both resource switches and enable at least one.",
  );
  return v as Source;
}
export function exclusions(v: unknown): Exclusions {
  fields(v, ["settings", "extensions"], "exclude");
  const { settings = [], extensions = [] } = v;
  check(
    Array.isArray(settings) &&
      settings.every(
        (x) =>
          label(x) ||
          (Array.isArray(x) &&
            x.length > 0 &&
            x.every((s) => typeof s === "string" && s.length > 0)),
      ),
    "Invalid setting exclusion. Use a setting name or a non-empty path.",
  );
  check(Array.isArray(extensions) && extensions.every(isExtension), "Invalid extension exclusion.");
  return { settings, extensions: extensions.map((id) => id.toLowerCase()) };
}
export function config(v: unknown): Config {
  fields(v, ["id", "sources", "exclude"], "profile configuration");
  const { id = "", sources = [], exclude = {} } = v;
  check(id === "" || label(id), "Invalid custom profile ID.");
  check(Array.isArray(sources), "Expected a list of sources.");
  return { id, sources: sources.map(source), exclude: exclusions(exclude) };
}
export function fromSettings(settings: Document): Config {
  return config({
    id: settings[prefix + "id"],
    sources: settings[prefix + "sources"],
    exclude: settings[prefix + "exclude"],
  });
}
export function rules(value: unknown, depth = 0): Rules {
  check(object(value) && depth < 50, "Invalid merge rules.");
  for (const v of Object.values(value)) {
    if (typeof v !== "string") {
      fields(v, ["strategy", "children"], "merge rule");
      if (v.children !== undefined) rules(v.children, depth + 1);
    }
    const s = typeof v === "string" ? v : v.strategy;
    check(s === "replace" || s === "shallow" || s === "deep", "Unknown merge strategy.");
  }
  return value as Rules;
}

function validateTree(node: Node, depth = 0) {
  check(depth < 128, "JSON nesting is too deep.");
  if (node.type === "object") {
    const unique = new Set<string>();
    for (const member of node.children ?? []) {
      const key = member.children![0]!.value as string;
      check(!unique.has(key), "Duplicate JSON key: " + key);
      unique.add(key);
    }
  }
  if (node.type === "number") check(Number.isFinite(node.value), "Non-finite JSON number.");
  for (const child of node.children ?? []) validateTree(child, depth + 1);
}
export function parseSettings(text: string): Document {
  const errors: ParseError[] = [];
  const tree = parseTree(text.replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true });
  check(
    !errors.length && tree?.type === "object",
    "Expected a valid JSONC object. Check settings.json.",
  );
  validateTree(tree);
  return getNodeValue(tree) as Document;
}

export type Edit = { path: string[]; value: unknown };
export function patch(text: string, edits: Edit[]): string {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  let body = text.slice(bom.length);
  const indent = body.match(/^\n?([ \t]+)"/m)?.[1] ?? "  ";
  const formattingOptions = {
    insertSpaces: !indent.includes("\t"),
    tabSize: indent.length,
    eol: text.includes("\r\n") ? "\r\n" : "\n",
  };
  for (const { path, value } of edits) {
    body = applyEdits(body, modify(body, path, value, { formattingOptions }));
  }
  parseSettings(body);
  return bom + body;
}
