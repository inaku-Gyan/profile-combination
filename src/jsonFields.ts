import { getNodeValue } from "jsonc-parser";
import { check, jsonTree, prefix, type Document } from "./config.js";

export type JsonField = { type: "object" | "array"; empty: "keep" | "omit" };
export const initialText = (field: JsonField) => (field.type === "object" ? "{}" : "[]");

export function parseField(raw: string, field: JsonField) {
  const text = raw.trim() ? raw.replace(/^\uFEFF/, "") : initialText(field);
  const node = jsonTree(text, (span, message) => {
    const lines = text.slice(0, span.offset).split("\n");
    throw new Error(
      "Line " + lines.length + ", column " + (lines.at(-1)!.length + 1) + ". " + message,
    );
  });
  check(node?.type === field.type, "Expected a JSONC " + field.type + ".");
  const empty = !node.children?.length;
  return {
    text: text.slice(node.offset, node.offset + node.length),
    value:
      empty && field.empty === "omit" ? undefined : (getNodeValue(node) as Document | unknown[]),
    empty,
  };
}

const settings = prefix + "settings";
const global = prefix + "global.";
export const fieldSpecs = {
  override: { type: "object", empty: "keep", parent: settings, key: "override" },
  ignore: { type: "array", empty: "omit", parent: settings, key: "ignore" },
  remove: { type: "array", empty: "keep", parent: settings, key: "remove" },
  settingsIgnore: { type: "array", empty: "omit", parent: global + "settings", key: "ignore" },
  extensionsIgnore: { type: "array", empty: "omit", parent: global + "extensions", key: "ignore" },
  mergeRules: { type: "object", empty: "omit", parent: global + "settings", key: "mergeRules" },
} as const;

export type Field = keyof typeof fieldSpecs;
export type TextSection = "settings" | "global";
export type FieldText = Partial<Record<Field, string>>;
export type FieldSource = { values: FieldText; version: string };
export function fieldsFor(part: TextSection, root: boolean): Field[] {
  if (part === "global") return ["settingsIgnore", "extensionsIgnore", "mergeRules"];
  return root ? ["ignore"] : ["override", "ignore", "remove"];
}
