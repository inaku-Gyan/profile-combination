import type { Reference, Source } from "../config.js";
import type { View } from "../review.js";
import { alertBox, button, checkbox, count, div, el, icon, note, profileIcon, tag } from "./dom.js";
import { labels, sections, type Drafts } from "./drafts.js";
import { extensionRows } from "./extensionRows.js";
import { extensionEditor } from "./extensionEditor.js";
import type { extensionBrowser } from "./extensions.js";
import { comparison } from "./settingsComparison.js";

type Profile = View["profiles"][number];
type Controls = {
  render: () => void;
  send: (action: string, data: Record<string, unknown>) => void;
  scratch: () => void;
  select: (p: Profile) => void;
};
function tool(label: string, glyph: string, run: () => void, cls = "") {
  const b = button("", run, cls, label);
  b.append(profileIcon(glyph), el("span", "tool-label", label));
  return b;
}
export function profileEditor(
  panel: HTMLElement,
  p: Profile,
  state: View,
  editor: Drafts,
  extensions: ReturnType<typeof extensionBrowser>,
  controls: Controls,
) {
  const { send, render, scratch, select } = controls;
  editor.sync(p);
  const { tab, config: draft } = editor;
  const root = p.config.root;
  const shared = tab === "extensions" && p.sharedExtensions;
  const review = state.settingsReview?.id === p.id ? state.settingsReview : undefined;
  const entries = extensionRows(
    p.inventory,
    state.provided,
    draft.extensions,
    !root &&
      (p.config.sources.some((s) => s.extensions) ||
        !!draft.extensions.install.length ||
        !!draft.extensions.remove.length ||
        editor.empty.extensions),
  );
  const tabs = div("section-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Profile sections");
  const section = el("section", "profile-section");
  section.id = "profile-section";
  section.setAttribute("role", "tabpanel");
  section.setAttribute("aria-labelledby", "section-" + tab);
  const bar = div("line section-head", el("h3", "grow", labels[tab]));
  const actions = div("section-actions");
  const hint = div("note section-hint");
  const overrides = el("textarea", "overrides");
  const extensionUI =
    tab === "extensions" && !shared
      ? extensionEditor(p, state, editor, entries, extensions, changed)
      : undefined;
  function save() {
    try {
      const config = editor.payload();
      editor.saving = tab;
      send("save", { id: p.id, config, part: tab, empty: editor.empty });
    } catch {
      overrides.setCustomValidity("Enter a JSON object or edit the JSONC file directly.");
      overrides.reportValidity();
    }
  }
  function change() {
    if (editor.dirty.has(tab)) return;
    section.querySelector(".settings-comparison")?.remove();
    editor.dirty.add(tab);
    scratch();
    header();
  }
  function changed() {
    change();
    render();
  }
  function header() {
    tabs.replaceChildren();
    for (const key of sections) {
      const active = key === tab;
      const label = labels[key];
      const b = button(
        "",
        () => {
          if (active) return;
          editor.scroll[tab] = panel.scrollTop;
          editor.tab = key;
          render();
          const main = document.querySelector("main")!;
          main.scrollTop = editor.scroll[key] ?? 0;
          document.getElementById("section-" + key)?.focus({ preventScroll: true });
        },
        active ? "tab active" : "tab",
        label,
      );
      b.id = "section-" + key;
      b.tabIndex = active ? 0 : -1;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(active));
      b.setAttribute("aria-controls", section.id);
      b.append(
        key === "metadata"
          ? profileIcon("settings-gear")
          : icon(key === "settings" ? "json" : "extension"),
        label,
      );
      const changes =
        key === "settings"
          ? review?.rows.length
          : key === "extensions" && !p.sharedExtensions
            ? entries.differences
            : 0;
      if (editor.dirty.has(key)) {
        b.append(el("span", "unsaved", "●"));
        b.title = label + " · Unsaved changes";
        b.setAttribute("aria-description", "Unsaved changes");
      } else if (changes) b.append(count(changes));
      b.onkeydown = (e) => {
        const index = sections.indexOf(tab);
        const next =
          e.key === "ArrowRight"
            ? (index + 1) % 3
            : e.key === "ArrowLeft"
              ? (index + 2) % 3
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? 2
                  : -1;
        if (next >= 0) {
          e.preventDefault();
          tabs.querySelectorAll("button")[next]?.click();
        }
      };
      tabs.append(b);
    }
    if (shared) return;
    const dirty = editor.dirty.has(tab);
    const saveButton = tool(
      "Save " + (tab === "extensions" ? "rules" : tab),
      "save",
      save,
      dirty ? "primary" : "",
    );
    saveButton.disabled = !dirty;
    const saves = div("section-saves", saveButton);
    if (dirty)
      saves.prepend(
        tool("Discard", "discard", () => {
          editor.finish(tab);
          render();
        }),
      );
    actions.replaceChildren(saves);
    hint.textContent = "";
    if (tab === "metadata") return;
    const ready =
      !root &&
      p.scope[tab] &&
      editor.canSync(tab) &&
      p.eligible &&
      p.stateIssue?.kind !== "corrupt";
    function sync(label: string, glyph: string, action: string, cls = "") {
      const b = tool(
        label,
        glyph,
        () => {
          const choices =
            action === "importSettings" && review?.kind === "import" ? editor.choices : undefined;
          send(action, { id: p.id, choices });
        },
        cls,
      );
      b.disabled = !ready;
      if (action === "applyExtensions") {
        b.title = "Apply all managed extensions, including unchecked and hidden items.";
        b.setAttribute("aria-description", b.title);
      }
      actions.append(b);
    }
    if (tab === "settings" && !root) {
      sync("Validate", "check", "validateSettings");
      sync("Apply…", "cloud-download", "applySettings");
      sync("Import…", "cloud-upload", "importSettings");
    }
    if (extensionUI) {
      actions.append(
        tool(editor.adding ? "Cancel" : "Add by ID", editor.adding ? "close" : "add", () => {
          if (editor.adding) editor.cancelAdd();
          else editor.adding = true;
          render();
          if (editor.adding) document.getElementById("extension-id")?.focus();
        }),
      );
      if (!root)
        sync("Apply all extensions", "cloud-download", "applyExtensions", dirty ? "" : "primary");
    }
    if (root)
      hint.textContent =
        "This root supplies its current " + tab + ". Only ignore rules can be changed here.";
    else if (!editor.canSync(tab)) {
      const pending = editor.dirty.has("metadata")
        ? "metadata"
        : tab === "extensions"
          ? "extension rules"
          : "settings";
      hint.textContent = "Save or discard your " + pending + " before syncing.";
    } else if (!p.scope[tab])
      hint.textContent = "Add a source or save a local declaration to manage " + tab + ".";
  }
  header();
  if (extensionUI) bar.append(extensionUI.counts);
  bar.append(actions);
  const navigation = div("section-navigation", tabs);
  if (extensionUI) navigation.append(bar, extensionUI.tools);
  else section.append(bar);
  section.append(hint);
  panel.append(navigation, section);
  if (tab === "metadata") {
    const alias = el("input");
    alias.placeholder = "Optional";
    alias.value = draft.id;
    alias.oninput = () => {
      draft.id = alias.value;
      change();
    };
    section.append(
      div(
        "line metadata-fields",
        el("label", "line", "Custom ID", alias),
        checkbox("Read-only root", draft.root, (v) => {
          draft.root = v;
          changed();
        }),
      ),
    );
    if (draft.root)
      section.append(
        note(
          "A root supplies its current settings and installed extensions. Clear sources, overrides, requirements and removals before saving.",
        ),
      );
    if (!draft.root || draft.sources.length) section.append(editSources());
    return;
  }
  if (shared) {
    section.append(extensions.inventory(p, state.globalExtensions, false));
    return;
  }
  if (tab === "settings") {
    if (review && editor.canSync(tab)) section.append(comparison(review, editor.choices));
    if (!root) {
      overrides.rows = 9;
      overrides.spellcheck = false;
      overrides.setAttribute("aria-label", "Setting overrides as JSON");
      overrides.value = editor.overrides;
      overrides.oninput = () => {
        overrides.setCustomValidity("");
        editor.overrides = overrides.value;
        change();
      };
      section.append(
        note("Local overrides as a JSON object. Delete an entry to follow its source."),
        overrides,
      );
    }
    const lists = div("columns", editRules("ignore"));
    if (!root) lists.append(editRules("remove"));
    section.append(lists);
  } else if (extensionUI) section.append(extensionUI.area);
  if (!root) {
    const keep = checkbox(
      "Keep managing " + tab + " even with empty declarations",
      editor.empty[tab],
      (value) => {
        editor.empty[tab] = value;
        changed();
      },
    );
    const info =
      "A source, requirement or removal enables this category. With no source or positive requirements, a removal rule or explicit empty declaration clears all managed " +
      tab +
      " on apply.";
    const hint = profileIcon("info");
    hint.title = info;
    keep.title = info;
    keep.setAttribute("aria-description", info);
    keep.append(hint);
    section.append(keep);
    if (
      !p.config.sources.some((s) => s[tab]) &&
      (editor.empty[tab] || draft[tab].remove.length) &&
      !(tab === "settings"
        ? Object.keys(draft.settings.override).length
        : draft.extensions.install.length)
    )
      hint.after(
        alertBox("Applying this definition clears all managed " + tab + " in " + p.name + "."),
      );
  }

  function reference(p: Profile): Reference {
    if (p.builtin) return { builtin: "default" };
    return p.config.id ? { id: p.config.id } : { profile: p.name };
  }
  function refers(r: Reference, p: Profile) {
    if ("builtin" in r) return p.builtin;
    return !p.builtin && ("id" in r ? r.id === p.config.id : p.name === r.profile);
  }
  function editSources() {
    const list = div("sources");
    function swap(index: number, direction: number) {
      const other = index + direction;
      const a = draft.sources;
      if (other < 0 || other >= a.length) return;
      [a[other], a[index]] = [a[index]!, a[other]!];
      changed();
    }
    draft.sources.forEach((s, i) => {
      const linked = state.profiles.find((x) => refers(s, x));
      const label = linked?.name ?? "Missing source";
      const info =
        "builtin" in s
          ? "Built-in"
          : "id" in s
            ? "ID · " + s.id
            : linked?.config.root
              ? "Root"
              : linked
                ? "Target"
                : s.profile;
      const name = linked
        ? button(label, () => select(linked), "source-link", "Open source · " + label)
        : el("strong", "", label);
      const row = div(
        "source",
        el("span", "muted", String(i + 1)),
        profileIcon(linked?.icon),
        div("line grow", name, tag(info)),
      );
      for (const k of ["settings", "extensions"] as const) {
        row.append(
          checkbox(
            k === "settings" ? "Settings" : "Extensions",
            s[k],
            (checked) => {
              s[k] = checked;
              change();
            },
            k === "extensions" && p.sharedExtensions && !s[k],
          ),
        );
      }
      const up = button("↑", () => swap(i, -1), "icon", "Move " + label + " up");
      const down = button("↓", () => swap(i, 1), "icon", "Move " + label + " down");
      up.disabled = i === 0;
      down.disabled = i === draft.sources.length - 1;
      row.append(
        div(
          "tools",
          up,
          down,
          button(
            "×",
            () => {
              draft.sources.splice(i, 1);
              changed();
            },
            "icon",
            "Remove " + label,
          ),
        ),
      );
      list.append(row);
    });
    const options = el("select");
    options.setAttribute("aria-label", "Available sources");
    for (const candidate of state.profiles) {
      if (
        candidate === p ||
        candidate.role === "inactive" ||
        candidate.problems.length ||
        draft.sources.some((s) => refers(s, candidate))
      )
        continue;
      const option = el(
        "option",
        "",
        candidate.name +
          (candidate.builtin
            ? " (built-in)"
            : candidate.config.id
              ? " · " + candidate.config.id
              : ""),
      );
      option.value = candidate.id;
      options.append(option);
    }
    const add = tool("Add source", "add", () => {
      const profile = state.profiles.find((n) => n.id === options.value);
      if (!profile) return;
      const s: Source = { ...reference(profile), settings: true, extensions: !p.sharedExtensions };
      draft.sources.push(s);
      changed();
    });
    add.disabled = !options.length;
    options.hidden = add.disabled;
    list.prepend(
      div(
        "line sources-head",
        el("h3", "", "Sources"),
        el("span", "muted grow", "Later sources take priority."),
        options,
        add,
      ),
    );
    if (!draft.sources.length)
      list.append(
        note("No sources selected. Use local rules to manage this profile independently."),
      );
    return list;
  }
  function editRules(field: "ignore" | "remove") {
    const label = field === "ignore" ? "Ignore" : "Remove & block inheritance";
    const panel = div(
      "grow",
      el("h3", "", label),
      note(
        field === "ignore"
          ? "Keep local, even when missing."
          : "Remove on apply and prevent inheritance.",
      ),
    );
    const items = draft.settings[field];
    for (const [i, entry] of items.entries()) {
      const name = Array.isArray(entry) ? entry.join(" › ") : entry;
      panel.append(
        div(
          "chip",
          el("code", "grow", name),
          button(
            "×",
            () => {
              items.splice(i, 1);
              changed();
            },
            "icon",
            "Clear " + field + " rule for " + name,
          ),
        ),
      );
    }
    const input = el("input");
    input.placeholder = "Setting or JSON path array";
    input.value = editor.settingInput[field];
    input.setAttribute("aria-label", label + " · settings");
    const add = () => {
      const value = input.value.trim();
      if (!value) return;
      if (value.startsWith("[")) {
        try {
          const path: unknown = JSON.parse(value);
          if (
            !Array.isArray(path) ||
            !path.length ||
            !path.every((s) => typeof s === "string" && s.length > 0)
          )
            throw new Error();
          draft.settings[field].push(path);
        } catch {
          input.setCustomValidity('Use a path like ["files.exclude","**/*.js"].');
          input.reportValidity();
          return;
        }
      } else items.push(value);
      editor.settingInput[field] = "";
      changed();
    };
    input.oninput = () => {
      editor.settingInput[field] = input.value;
      input.setCustomValidity("");
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") add();
    };
    panel.children[1]!.after(
      div("tools", input, button("Add", add, "", "Add settings " + field + " rule")),
    );
    return panel;
  }
}
