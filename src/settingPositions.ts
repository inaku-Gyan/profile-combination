import { findNodeAtLocation, findNodeAtOffset, getNodePath, type Node } from "jsonc-parser";
import { controlKey, prefix, settingName, type TextSpan } from "./config.js";
import { pathOf, showKey } from "./units.js";
import type { SettingDifference } from "./settingOrigins.js";

// Only actual tokens are hover targets. While editing JSONC, whitespace,
// comments and separators often belong to an enclosing object in the tree.
export function settingAt(tree: Node, offset: number) {
  const node = findNodeAtOffset(tree, offset);
  if (!node || node === tree) return;
  if (node.type === "property" && offset !== node.colonOffset) return;
  const container = node.type === "object" || node.type === "array";
  if (container && offset !== node.offset && offset !== node.offset + node.length - 1) return;
  const path: string[] = [];
  const token = node.type === "property" ? node.children![0]! : node;
  for (const part of getNodePath(token)) {
    if (typeof part === "number") break;
    path.push(part);
  }
  if (path[0] === prefix + "settings" && path[1] === "override") path.splice(0, 2);
  if (!path.length || controlKey(path[0]!) || controlKey(settingName(path) ?? "")) return;
  return {
    path,
    span:
      container || node.type === "property"
        ? { offset, length: 1 }
        : { offset: node.offset, length: node.length },
  };
}

export type DifferenceMarker = TextSpan & { message: string };

export function differenceMarkers(tree: Node, differences: SettingDifference[]) {
  const markers: DifferenceMarker[] = [];
  const missing = new Map<number, string[]>();
  for (const { key, action } of differences) {
    const path = pathOf(key);
    if (action === "add") {
      let parent = tree;
      for (const part of path.slice(0, -1)) {
        const child = findNodeAtLocation(parent, [part]);
        if (child?.type !== "object") break;
        parent = child;
      }
      const list = missing.get(parent.offset) ?? [];
      list.push(showKey(key));
      missing.set(parent.offset, list);
      continue;
    }
    const token = findNodeAtLocation(tree, path)?.parent?.children?.[0];
    if (!token) continue;
    const message =
      action === "remove"
        ? showKey(key) + " is absent from the definition. Apply will remove it."
        : showKey(key) + " differs from the definition. Apply will update it.";
    markers.push({ offset: token.offset, length: token.length, message });
  }
  for (const [offset, names] of missing)
    markers.push({
      offset,
      length: 1,
      message: "Apply will add missing settings · " + names.join(", "),
    });
  return markers;
}
