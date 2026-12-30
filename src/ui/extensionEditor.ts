import { extensionId, isExtension } from "../identifiers.js";
import type { View } from "../review.js";
import {
  button,
  details,
  div,
  el,
  explain,
  groupInfo,
  icon,
  note,
  profileIcon,
  count,
  alertBox,
  rememberExpansion,
} from "./dom.js";
import type { Drafts } from "./drafts.js";
import {
  groups,
  moveRules,
  ruleKeys,
  type ProtectedRule,
  type Rule,
  type extensionRows,
} from "./extensionRows.js";
import { groupSelection, moveMenu, ruleLabels } from "./extensionSelection.js";
import type { extensionBrowser } from "./extensions.js";

type Entries = ReturnType<typeof extensionRows>;
type Profile = View["profiles"][number];

const groupHelp = {
  Inherit:
    "A source supplies these extensions. Move one to Install to keep it even if the source drops it.",
  Install:
    "This profile requires these extensions locally, including dependencies and pack members. Apply installs missing requirements.",
  Remove: "Block these extensions from being inherited. Apply uninstalls managed copies when safe.",
  Ignore:
    "Leave each extension installed or absent as it is. This profile’s own copy won’t supply it to other profiles.",
  Extra:
    "These installed extensions have no remaining requirement. Apply removes them. Choose Install or Ignore to keep them.",
  "Awaiting checks":
    "Apply checks whether other extensions still need these installations before deciding what to remove.",
  Unmanaged:
    "These installations are outside extension management. Adding an extension source or an install or remove rule puts the whole category in scope.",
  Installed:
    "This root supplies these installed Marketplace extensions to profiles that inherit its extensions.",
  Protected:
    "Apply leaves these extensions alone. Check each row for the reason. Local rules appear in their own groups.",
};

function option(label: string, value: string) {
  const node = el("option", "", label);
  node.value = value;
  return node;
}

export function extensionEditor(
  p: Profile,
  state: View,
  editor: Drafts,
  entries: Entries,
  browser: ReturnType<typeof extensionBrowser>,
  changed: () => void,
) {
  const area = div("extension-editor");
  const root = p.builtin || p.config.root;
  editor.retainSelectable(entries.rows);
  const menu = moveMenu(editor, root, changed, filter);
  const move = (id: string, rule: Rule) => {
    moveRules(editor.config.extensions, new Set([id]), rule);
    changed();
    const entry = document.querySelector<HTMLElement>('[data-extension="' + CSS.escape(id) + '"]');
    if (entry) {
      entry.closest("details")!.open = true;
      entry.querySelector("input")?.focus({ preventScroll: true });
      entry.scrollIntoView({ block: "nearest" });
    }
  };
  if (editor.adding) {
    const input = el("input");
    input.placeholder = "publisher.extension";
    input.setAttribute("aria-label", "Extension ID");
    input.id = "extension-id";
    input.value = editor.newID;
    input.oninput = () => {
      editor.newID = input.value;
      input.setCustomValidity("");
    };
    const rule = el("select");
    rule.setAttribute("aria-label", "New extension rule");
    for (const key of ruleKeys)
      if (!root || key === "ignore") rule.append(option(ruleLabels[key], key));
    rule.value = root ? "ignore" : editor.newRule;
    rule.onchange = () => {
      editor.newRule = rule.value as Rule;
    };
    const add = () => {
      const id = input.value.trim().toLowerCase();
      const problem = !isExtension(id)
        ? "Enter a publisher.extension ID."
        : entries.rows.some((row) => row.id === id && row.group === "Protected") ||
            state.provided.builtin.includes(id) ||
            state.provided.ignored.includes(id) ||
            id === extensionId
          ? "This extension is protected or ignored globally."
          : "";
      if (problem) {
        input.setCustomValidity(problem);
        input.reportValidity();
        return;
      }
      editor.search = "";
      editor.differences = false;
      editor.cancelAdd();
      move(id, rule.value as Rule);
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") add();
    };
    area.append(
      div("tools add-extension", input, rule, button("Add", add, "primary", "Add extension rule")),
    );
  }
  const input = el("input");
  input.type = "search";
  input.placeholder = "Filter by name or ID";
  input.setAttribute("aria-label", "Filter extensions by name or ID");
  explain(
    input,
    "Filter by name or ID. Hidden selections stay selected. Apply still covers all managed extensions in scope.",
  );
  input.value = editor.search;
  const toggle = button(
    "",
    () => {
      editor.differences = !editor.differences;
      filter();
    },
    "",
    "Show differences only",
  );
  toggle.append(
    profileIcon("filter"),
    el("span", "tool-label", "Differences"),
    count(entries.differences),
  );
  explain(
    toggle,
    "Show only differences for this profile. Filtering leaves the selection and Apply scope unchanged.",
  );
  const tools = div(
    "line extension-tools",
    menu.actions,
    div("extension-filters", el("label", "filter", icon("search"), input), toggle),
  );
  const counts = div("line sync-counts");
  if (entries.missing) counts.append(el("span", "count-missing", entries.missing + " missing"));
  if (entries.removing)
    counts.append(el("span", "count-removing", entries.removing + " to remove"));
  const pending = entries.rows.filter((row) => row.status === "Pending").length;
  if (pending) counts.append(el("span", "muted", pending + " pending"));
  if (
    !entries.differences &&
    !entries.protectedRules.some((item) => item.state === "conflict") &&
    !editor.dirty.has("extensions") &&
    p.scope.extensions &&
    !root &&
    !p.inventory.error
  )
    counts.append(
      explain(
        el("span", "muted", "Up to date"),
        "This profile has no managed extension changes. Downstream profiles may still need updates.",
      ),
    );
  if (p.inventory.error && !p.problems.length && p.inventory.error !== p.blocked)
    area.append(alertBox(p.inventory.error));
  function protectedRule({ id, rule, reason, state, hint }: ProtectedRule) {
    const info = div(
      "line extension-info",
      el("span", state === "conflict" ? "remove-status" : "muted", reason),
    );
    const entry = explain(browser.entry(id, info), hint);
    entry.ariaLabel += " · Local " + rule + " rule";
    const clear = button(
      "Clear local rule",
      () => {
        const rules = editor.config.extensions;
        rules[rule] = rules[rule].filter((key) => key !== id);
        changed();
        document
          .querySelector<HTMLButtonElement>(".section-saves .primary")
          ?.focus({ preventScroll: true });
      },
      "clear-rule",
      "Clear local " + rule + " rule for " + id,
    );
    explain(
      clear,
      "Remove this rule from the draft. Saving may change downstream requirements without uninstalling the extension.",
    );
    const row = div("extension-rule protected-rule " + state, entry, clear);
    row.dataset.localRule = id;
    return row;
  }
  const list = div("groups");
  function filter() {
    toggle.classList.toggle("picked", editor.differences);
    toggle.setAttribute("aria-pressed", String(editor.differences));
    const query = editor.search.toLowerCase().trim();
    const filtered = !!query || editor.differences;
    const matches = entries.rows.filter(
      (row) => (!editor.differences || row.status) && browser.matches(row.id, query),
    );
    const declarations = editor.differences
      ? []
      : entries.protectedRules.filter((item) => browser.matches(item.id, query));
    const update = () => {
      // A filter can hide every selected row while selection is still active.
      list.classList.toggle("has-selection", editor.selectedExtensions.size > 0);
      menu.update(matches);
    };
    update();
    // Filtering can replace a group before the browser fires its toggle event.
    list
      .querySelectorAll<HTMLDetailsElement>("details:has(.extension-rule)")
      .forEach(rememberExpansion);
    list.replaceChildren();
    for (const group of groups) {
      const rows = matches.filter((r) => r.group === group);
      const rules = declarations.filter((item) => ruleLabels[item.rule] === group);
      const size = rows.length + rules.length;
      if (
        !size &&
        (filtered || root || !["Inherit", "Install", "Remove", "Ignore", "Extra"].includes(group))
      )
        continue;
      const name = root && group === "Unmanaged" ? "Installed" : group;
      const section = details(
        JSON.stringify([p.id, group, filtered]),
        name,
        size,
        size > 0 && (filtered || group !== "Protected"),
      );
      section.classList.add("extension-group");
      const summary = section.querySelector("summary")!;
      groupInfo(summary, groupHelp[name]);
      const selection =
        group !== "Protected"
          ? groupSelection(name, rows, editor.selectedExtensions, update)
          : undefined;
      if (selection) summary.firstChild!.after(el("label", "check extension-check", selection.all));
      const missing = rows.filter((r) => r.status === "Missing").length;
      const removing = rows.filter((r) => r.status === "Extra" || r.status === "To remove").length;
      if (missing) summary.append(el("small", "count-missing", missing + " missing"));
      if (removing) summary.append(el("small", "count-removing", removing + " to remove"));
      // A draft move can temporarily empty a group. Keep its expansion
      // preference for when the user discards or moves an extension back.
      if (!size) {
        section.ontoggle = null;
        section.open = false;
      }
      if (group === "Awaiting checks")
        section.append(
          note(
            "Some installed extensions may be needed by missing requirements. Apply checks dependencies before removing anything.",
          ),
        );
      if (group === "Unmanaged" && !root)
        section.append(
          note(
            "These local extensions are outside the saved scope. Add a source or save a requirement to manage this category.",
          ),
        );
      for (const { id, origin, status } of rows) {
        const info = div("line extension-info");
        if (origin) info.append(el("span", "muted", origin));
        if (status)
          info.append(
            el(
              "span",
              "tag " +
                (status === "Missing" ? "warning" : status === "Pending" ? "" : "remove-status"),
              status,
            ),
          );
        const row = div("extension-rule", browser.entry(id, info));
        row.dataset.extension = id;
        if (selection) row.prepend(el("label", "check extension-check", selection.items.get(id)!));
        section.append(row);
      }
      for (const item of rules) section.append(protectedRule(item));
      list.append(section);
    }
    if (!matches.length)
      list.prepend(note(filtered ? "No matching extensions." : "No extensions to show."));
  }
  input.oninput = () => {
    editor.search = input.value;
    filter();
  };
  filter();
  area.append(list);
  return { area, tools, counts };
}
