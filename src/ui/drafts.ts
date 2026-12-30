import type { Section } from "../apply.js";
import type { Config } from "../config.js";
import { fieldSpecs, parseField, type FieldSource } from "../jsonFields.js";
import type { View } from "../review.js";
import type { TreeView } from "./tree.js";
import type { ExtensionRow, Rule } from "./extensionRows.js";

type Profile = View["profiles"][number];
type Tab = Section | "global";
export const labels = {
  metadata: "Metadata",
  settings: "Settings",
  extensions: "Extensions",
  global: "Global rules",
};
export const sections = Object.keys(labels) as Tab[];
export function tabsFor(builtin: boolean) {
  return sections.filter((key) => key !== (builtin ? "metadata" : "global"));
}

export class Drafts {
  tab: Tab = "metadata";
  tree: TreeView = { filter: "all" };
  dirty = new Set<Tab>();
  saving: Tab | undefined;
  config!: Config;
  empty = { settings: false, extensions: false };
  settingsFields!: FieldSource;
  globalFields: FieldSource | undefined;
  adding = false;
  newID = "";
  newRule: Rule = "install";
  search = "";
  differences = false;
  selectedExtensions = new Set<string>();
  scroll: Partial<Record<Tab, number>> = {};
  sync(p: Profile) {
    if (!this.config) this.config = structuredClone(p.config);
    else if (!this.dirty.has("metadata")) {
      const { id, root, sources } = p.config;
      this.config = { ...this.config, id, root, sources: structuredClone(sources) };
    }
    if (!this.dirty.has("settings")) {
      this.config.settings = structuredClone(p.config.settings);
      this.settingsFields = structuredClone(p.settingsFields);
      this.empty.settings = p.explicit.settings;
    }
    if (!this.dirty.has("global")) this.globalFields = structuredClone(p.globalFields);
    if (!this.dirty.has("extensions")) {
      this.config.extensions = structuredClone(p.config.extensions);
      this.empty.extensions = p.explicit.extensions;
    }
  }
  cancelAdd() {
    this.adding = false;
    this.newID = "";
    this.newRule = "install";
  }
  retainSelectable(rows: ExtensionRow[]) {
    if (!this.selectedExtensions.size) return;
    const available = new Set(rows.filter((r) => r.group !== "Protected").map((r) => r.id));
    for (const id of this.selectedExtensions)
      if (!available.has(id)) this.selectedExtensions.delete(id);
  }
  finish(part: Tab) {
    this.dirty.delete(part);
    if (part === "extensions") {
      this.cancelAdd();
      this.selectedExtensions.clear();
    }
  }
  payload() {
    const { id, root, sources, extensions } = this.config;
    if (this.tab === "metadata") return { id, root, sources };
    if (this.tab === "extensions") return { extensions };
    if (this.tab === "global") return { ...this.globalFields! };
    return { ...this.settingsFields, keep: this.empty.settings };
  }
  clearsSettings() {
    const { override, remove } = this.settingsFields.values;
    if (override === undefined || remove === undefined) return false;
    try {
      return (
        parseField(override, fieldSpecs.override).empty &&
        (this.empty.settings || !parseField(remove, fieldSpecs.remove).empty)
      );
    } catch {
      return false;
    }
  }
  canSync(part: Section) {
    return !this.dirty.has("metadata") && !this.dirty.has("global") && !this.dirty.has(part);
  }
}
