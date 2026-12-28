import type { Section } from "../apply.js";
import type { Config } from "../config.js";
import type { View } from "../review.js";
import type { ExtensionRow, Rule } from "./extensionRows.js";

type Profile = View["profiles"][number];
export const labels = { metadata: "Metadata", settings: "Settings", extensions: "Extensions" };
export const sections = Object.keys(labels) as Section[];

export class Drafts {
  tab: Section = "metadata";
  dirty = new Set<Section>();
  saving: Section | undefined;
  config!: Config;
  empty = { settings: false, extensions: false };
  overrides = "";
  settingInput = { ignore: "", remove: "" };
  choices: Record<string, string> = {};
  adding = false;
  newID = "";
  newRule: Rule = "install";
  search = "";
  differences = false;
  selectedExtensions = new Set<string>();
  scroll: Partial<Record<Section, number>> = {};
  sync(p: Profile) {
    if (!this.config) this.config = structuredClone(p.config);
    else if (!this.dirty.has("metadata")) {
      const { id, root, sources } = p.config;
      this.config = { ...this.config, id, root, sources: structuredClone(sources) };
    }
    if (!this.dirty.has("settings")) {
      this.config.settings = structuredClone(p.config.settings);
      this.overrides = JSON.stringify(p.config.settings.override, null, 2);
      this.empty.settings = p.explicit.settings;
    }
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
  finish(part: Section) {
    this.dirty.delete(part);
    if (part === "extensions") {
      this.cancelAdd();
      this.selectedExtensions.clear();
    }
    if (part === "settings") {
      this.choices = {};
      this.settingInput = { ignore: "", remove: "" };
    }
  }
  payload() {
    const { id, root, sources, extensions } = this.config;
    if (this.tab === "metadata") return { id, root, sources };
    if (this.tab === "extensions") return { extensions };
    const value: unknown = JSON.parse(this.overrides);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Expected a JSON object.");
    return { settings: { ...this.config.settings, override: value } };
  }
  canSync(part: Section) {
    return !this.dirty.has("metadata") && !this.dirty.has(part);
  }
}
