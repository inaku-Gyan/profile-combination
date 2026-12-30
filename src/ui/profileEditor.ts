import type { View } from "../review.js";
import type { ReferenceSection } from "../settingsReference.js";
import {
  alertBox,
  button,
  checkbox,
  count,
  div,
  el,
  explain,
  icon,
  note,
  profileIcon,
  tag,
} from "./dom.js";
import { labels, tabsFor, type Drafts } from "./drafts.js";
import { jsonEditor, mergeExample } from "./jsonEditor.js";
import type { Field } from "../jsonFields.js";
import { extensionRows } from "./extensionRows.js";
import { extensionEditor } from "./extensionEditor.js";
import type { extensionBrowser } from "./extensions.js";
import { comparison } from "./settingsComparison.js";
import { refers, sourceChoices, sourceLabel, sourceMenu } from "./sourceMenu.js";

type Profile = View["profiles"][number];
type Controls = {
  render: () => void;
  send: (action: string, data: Record<string, unknown>) => void;
  showReference: (section: ReferenceSection) => void;
  scratch: () => void;
  select: (p: Profile) => void;
};
export function referenceButton(
  state: View,
  section: ReferenceSection,
  show: Controls["showReference"],
) {
  const totals = state.referenceCounts?.[section];
  const merge = section === "mergeRules";
  const scope = section === "ignore" ? "Default" : "global";
  const name = merge ? "merge rules" : "exclusions";
  const label = "View " + name;
  const b = button(label, () => show(section), "view-rules", "View " + scope + " " + name);
  b.prepend(profileIcon("file-code"));
  if (!totals) {
    b.disabled = true;
    return explain(b, "Check Default’s settings and refresh the manager.");
  }
  const amount = totals.user + " + " + totals.builtin;
  b.append(el("span", "count", amount));
  const overlaps = "overlaps" in totals ? totals.overlaps : 0;
  if (overlaps)
    b.append(el("span", "rule-overlap", overlaps + (overlaps === 1 ? " overlap" : " overlaps")));
  const saved = merge ? "custom rules" : "ignore paths";
  const automatic = merge ? "built-in strategies" : "automatic exclusions";
  const hint = merge
    ? "Custom rules take priority."
    : overlaps
      ? overlaps +
        (overlaps === 1 ? " saved path is" : " saved paths are") +
        " already protected. Open the list to see why."
      : "An entry can count on both sides.";
  return explain(
    b,
    `Open ${scope} ${name} in a read-only JSONC tab. Saved ${saved} (${totals.user}) + ${automatic} (${totals.builtin}). ${hint}`,
  );
}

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
  if (p.builtin && editor.tab === "metadata") editor.tab = "settings";
  const { tab, config: draft } = editor;
  const root = p.config.root || p.builtin;
  const availableTabs = tabsFor(p.builtin);
  const review = state.settingsReview?.id === p.id ? state.settingsReview : undefined;
  const entries = extensionRows(
    p.inventory,
    state,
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
  const inputs: ReturnType<typeof jsonEditor>[] = [];
  let updateWarning: (() => void) | undefined;
  function field(key: Field) {
    const source = tab === "global" ? editor.globalFields! : editor.settingsFields;
    const control = jsonEditor(key, source, () => {
      change();
      updateWarning?.();
    });
    if (editor.dirty.has(tab)) control.validate();
    inputs.push(control);
    if (key === "mergeRules" || key === "settingsIgnore" || (key === "ignore" && p.builtin))
      control.panel.append(referenceButton(state, key, controls.showReference));
    return control.panel;
  }
  const extensionUI =
    tab === "extensions"
      ? extensionEditor(p, state, editor, entries, extensions, changed)
      : undefined;
  function save() {
    const invalid = inputs.filter((item) => !item.validate(true));
    if (invalid.length) {
      invalid[0]!.input.focus();
      return;
    }
    const config = editor.payload();
    editor.saving = tab;
    if (tab === "global") send("saveGlobalRules", { id: p.id, config });
    else send("save", { id: p.id, config, part: tab, empty: editor.empty });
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
    for (const key of availableTabs) {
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
          : key === "global"
            ? profileIcon("globe")
            : icon(key === "settings" ? "json" : "extension"),
        label,
      );
      const changes =
        key === "settings" ? review?.rows.length : key === "extensions" ? entries.differences : 0;
      if (editor.dirty.has(key)) {
        b.append(el("span", "unsaved", "●"));
        b.title = label + " · Unsaved changes";
        b.setAttribute("aria-description", "Unsaved changes");
      } else if (changes) b.append(count(changes));
      b.onkeydown = (e) => {
        const index = availableTabs.indexOf(tab);
        const length = availableTabs.length;
        const next =
          e.key === "ArrowRight"
            ? (index + 1) % length
            : e.key === "ArrowLeft"
              ? (index + length - 1) % length
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? length - 1
                  : -1;
        if (next >= 0) {
          e.preventDefault();
          tabs.querySelectorAll("button")[next]?.click();
        }
      };
      tabs.append(b);
    }
    const dirty = editor.dirty.has(tab);
    const saveButton = tool(
      "Save " + (tab === "extensions" ? "rules" : tab === "global" ? "global rules" : tab),
      "save",
      save,
      dirty ? "primary" : "",
    );
    saveButton.disabled = !dirty;
    explain(
      saveButton,
      {
        metadata:
          "Save this profile’s ID, role and sources. Apply settings and extensions separately.",
        settings: "Save this profile’s settings rules. Use Apply to update the actual settings.",
        extensions:
          "Save this profile’s extension rules. Use Apply to install or remove extensions.",
        global: "Save rules for all managed profiles. Apply changes separately.",
      }[tab],
    );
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
    if (tab === "global") {
      hint.textContent =
        "These rules affect all managed profiles, even those that don’t inherit from Default. Apply changes separately.";
      return;
    }
    const resource = tab;
    const effects = p.effects[resource];
    const ready = editor.canSync(resource);
    const canEdit = ready && p.eligible && p.scope[resource];
    if (tab === "settings" && !root) {
      const validate = tool("Validate", "check", () => send("validateSettings", { id: p.id }));
      validate.disabled = !canEdit;
      explain(
        validate,
        "Compare this profile’s current settings with its saved rules and sources without changing them.",
      );
      actions.append(validate);
    }
    if (extensionUI) {
      const add = tool(
        editor.adding ? "Cancel" : "Add by ID",
        editor.adding ? "close" : "add",
        () => {
          if (editor.adding) editor.cancelAdd();
          else editor.adding = true;
          render();
          if (editor.adding) document.getElementById("extension-id")?.focus();
        },
      );
      if (!editor.adding)
        explain(
          add,
          "Add a rule using a publisher.extension ID, even for a missing extension. Adding a rule leaves installations unchanged.",
        );
      actions.append(add);
    }
    const action = resource === "settings" ? "applySettings" : "applyExtensions";
    const run = () =>
      effects.downstream
        ? send("preview", { id: p.id, resource })
        : send(action, { id: p.id, onlyCurrent: true });
    const primary = resource === "extensions" && !dirty ? "primary" : "";
    const apply = tool(
      effects.downstream || resource === "settings" ? "Apply…" : "Apply",
      "cloud-download",
      run,
      primary,
    );
    apply.disabled = !ready || !effects.branch;
    const single =
      resource === "extensions"
        ? "Apply to this profile only. After checks, install missing requirements and remove extras without another prompt. Includes hidden and unchecked rows."
        : "Review the settings diff for this profile. Confirm to replace managed settings with the saved definition.";
    const scope = root ? "downstream profiles" : "this profile and downstream profiles";
    if (root && !effects.downstream)
      explain(apply, "No downstream profiles inherit " + resource + " from this root.");
    else if (effects.downstream)
      explain(
        apply,
        `Review ${resource} changes for ${scope} before applying.` +
          (resource === "extensions" ? " Includes hidden and unchecked rows." : ""),
      );
    else explain(apply, single);
    if (!root && effects.downstream) {
      const toggle = el("button", "apply-toggle " + primary, profileIcon("chevron-down"));
      toggle.type = "button";
      toggle.setAttribute("aria-label", "Apply options");
      toggle.setAttribute("aria-haspopup", "menu");
      explain(
        toggle,
        "Choose whether to update this profile alone or include downstream profiles.",
      );
      toggle.disabled = !ready || (!effects.branch && !effects.current);
      const menu = div("source-menu apply-menu");
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "Apply options");
      menu.popover = "auto";
      toggle.popoverTargetElement = menu;
      toggle.ariaExpanded = "false";
      menu.onbeforetoggle = (e) => {
        toggle.ariaExpanded = String(e.newState === "open");
      };
      const justHere = button("Apply to this profile only", () => {
        menu.hidePopover();
        send(action, { id: p.id, onlyCurrent: true });
      });
      justHere.setAttribute("role", "menuitem");
      explain(justHere, single);
      justHere.disabled = !canEdit || !effects.current;
      justHere.autofocus = true;
      toggle.onkeydown = (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          toggle.click();
        }
      };
      menu.onkeydown = (e) => {
        if (e.key === "Tab") menu.hidePopover();
      };
      menu.append(justHere);
      actions.append(div("split-apply", apply, toggle, menu));
    } else actions.append(apply);
    if (resource === "settings" && !root) {
      const importButton = tool("Import…", "cloud-upload", () =>
        send("importSettings", { id: p.id }),
      );
      importButton.disabled = !canEdit || !p.effects.importSettings;
      explain(
        importButton,
        "Review all current settings differences and save them as this profile’s rules. Missing settings can block inheritance.",
      );
      actions.append(importButton);
    }
    if (effects.problem) hint.textContent = effects.problem;
    else if (editor.dirty.has("global"))
      hint.textContent = "Save or discard your global rules before applying.";
    else if (root)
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
        explain(
          el("label", "line", "Custom ID", alias),
          "A unique ID lets other profiles refer to this source after a rename. Existing name references stay unchanged.",
        ),
        explain(
          checkbox("Read-only root", draft.root, (v) => {
            draft.root = v;
            changed();
          }),
          "A root supplies its current settings and Marketplace extensions. Apply updates only its downstream profiles.",
        ),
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
  if (tab === "global") {
    section.append(
      div("columns", field("settingsIgnore"), field("extensionsIgnore")),
      field("mergeRules"),
      mergeExample(),
    );
    return;
  }
  if (tab === "settings") {
    if (review && editor.canSync(tab)) section.append(comparison(review));
    if (root) section.append(field("ignore"));
    else section.append(field("override"), div("columns", field("ignore"), field("remove")));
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
    explain(
      keep,
      "Keep managing " +
        tab +
        " when local rules are empty. With no " +
        tab +
        " source, an empty declaration or a removal rule alone clears all managed " +
        tab +
        " on Apply.",
    );
    keep.append(profileIcon("info"));
    section.append(keep);
    if (!p.config.sources.some((s) => s[tab])) {
      const warning = alertBox(
        "Applying this definition clears all managed " + tab + " in " + p.name + ".",
      );
      section.append(warning);
      updateWarning = () => {
        const clears =
          tab === "settings"
            ? editor.clearsSettings()
            : !draft.extensions.install.length &&
              (editor.empty.extensions || !!draft.extensions.remove.length);
        warning.hidden = !clears;
      };
      updateWarning();
    }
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
      const name = linked
        ? button(label, () => select(linked), "source-link", "Open source · " + label)
        : el("strong", "", label);
      const row = div(
        "source",
        el("span", "muted", String(i + 1)),
        profileIcon(linked?.icon),
        div("line grow", name, tag(sourceLabel(s, linked))),
      );
      for (const k of ["settings", "extensions"] as const) {
        row.append(
          explain(
            checkbox(k === "settings" ? "Settings" : "Extensions", s[k], (checked) => {
              s[k] = checked;
              change();
            }),
            k === "settings"
              ? "Inherit settings from " +
                  label +
                  ". Apply can replace local edits across all managed settings."
              : "Inherit extension requirements from " +
                  label +
                  ". Apply can install missing extensions and remove managed extras.",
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
    const choices = sourceChoices(state.profiles, p, draft.sources);
    const menu = sourceMenu(choices, (source) => {
      draft.sources.push(source);
      changed();
      const focus = choices.length > 1 ? ".add-source" : ".sources .source:last-child input";
      document.querySelector<HTMLElement>(focus)?.focus();
    });
    list.prepend(
      div(
        "line sources-head",
        explain(
          el("h3", "", "Sources"),
          "Choose settings, extensions or both for each source. Later sources take priority, then this profile’s own rules.",
        ),
        el("span", "muted grow", "Later sources take priority."),
        ...menu,
      ),
    );
    if (!draft.sources.length)
      list.append(
        note("No sources selected. Use local rules to manage this profile independently."),
      );
    return list;
  }
}
