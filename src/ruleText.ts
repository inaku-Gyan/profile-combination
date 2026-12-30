import { applyEdits, createScanner, findNodeAtLocation, type Node } from "jsonc-parser";
import { appendProperty, check, checkedTree, indentOf, lineIndent } from "./config.js";
import { fieldSpecs, type Field, type FieldText } from "./jsonFields.js";

// Show only the value, without its enclosing object's indentation. Never
// send the rest of settings.json to an editor to preserve its formatting.
export function fieldText(text: string, fields: Field[]): FieldText {
  const body = text.replace(/^\uFEFF/, "");
  const root = checkedTree(body);
  const result: FieldText = {};
  for (const field of fields) {
    const { parent, key } = fieldSpecs[field];
    const node = findNodeAtLocation(root, [parent, key]);
    if (!node) continue;
    const indent = lineIndent(body, node.offset);
    result[field] = body
      .slice(node.offset, node.offset + node.length)
      .split(/\r?\n/)
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
      .join("\n");
  }
  return result;
}

// Remove one property and exactly one separator. A preceding or following
// comment belongs to the file, even for the last field with a trailing comma.
function dropField(body: string, node: Node) {
  const prop = node.parent!;
  const items = prop.parent!.children!;
  const previous = items[items.indexOf(prop) - 1];
  const scanner = createScanner(body, true);
  let start = prop.offset,
    end = prop.offset + prop.length;
  scanner.setPosition(end);
  scanner.scan();
  const edits = [];
  const comma = scanner.getTokenOffset();
  if (body[comma] === ",") {
    if (comma === end) end++;
    else edits.push({ offset: comma, length: 1, content: "" });
  } else if (previous) {
    scanner.setPosition(previous.offset + previous.length);
    scanner.scan();
    check(body[scanner.getTokenOffset()] === ",", "Missing field separator.");
    edits.push({ offset: scanner.getTokenOffset(), length: 1, content: "" });
  }
  const line = body.lastIndexOf("\n", start - 1) + 1;
  const newline = /^[ \t]*\r?\n/.exec(body.slice(end));
  const key = prop.children![0]!;
  const colon = prop.colonOffset!;
  const between = body.slice(key.offset + key.length, colon) + body.slice(colon + 1, node.offset);
  const content = between.includes("/") ? between : "";
  if (!content && newline && !body.slice(line, start).trim()) {
    start = line;
    end += newline[0].length;
  }
  edits.push({ offset: start, length: end - start, content });
  return applyEdits(body, edits);
}

export function patchFields(text: string, edits: ReadonlyMap<Field, string | undefined>) {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  let body = text.slice(bom.length);
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const indent = indentOf(body);
  for (const [field, raw] of edits) {
    const root = checkedTree(body);
    const { parent, key } = fieldSpecs[field];
    const container = findNodeAtLocation(root, [parent]);
    const node = container && findNodeAtLocation(container, [key]);
    if (raw === undefined) {
      if (node) body = dropField(body, node);
      continue;
    }
    const pad = node
      ? lineIndent(body, node.offset)
      : container
        ? lineIndent(body, container.offset) + indent
        : indent.repeat(2);
    const value = raw.replace(/\r?\n/g, eol + pad);
    if (node) {
      body = body.slice(0, node.offset) + value + body.slice(node.offset + node.length);
    } else if (container) {
      check(container.type === "object", "Invalid " + parent + ".");
      body = appendProperty(body, container, key, value);
    } else {
      const object = "{" + eol + pad + JSON.stringify(key) + ": " + value + eol + indent + "}";
      body = appendProperty(body, root, parent, object);
    }
  }
  checkedTree(body);
  return bom + body;
}
