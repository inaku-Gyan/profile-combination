import { button, div, el, explain, profileIcon, readingPosition, toast } from "./dom.js";
import type { Drafts } from "./drafts.js";
import { moveRules, ruleMoves, type ExtensionRow, type Rule } from "./extensionRows.js";

export const ruleLabels = {
  install: "Install",
  remove: "Remove",
  ignore: "Ignore",
  clear: "Clear local rules",
};

function check(label: string) {
  const box = el("input");
  box.type = "checkbox";
  box.title = label;
  box.setAttribute("aria-label", label);
  return box;
}

// Each group owns just the matching rows, even while collapsed. Rebuild its
// checkboxes on filtering, but keep the complete selection in the profile.
export function groupSelection(
  name: string,
  rows: ExtensionRow[],
  selected: Set<string>,
  update: () => void,
) {
  const all = check("Select all matching extensions in " + name);
  all.disabled = !rows.length;
  const items = new Map<string, HTMLInputElement>();
  function sync() {
    let count = 0;
    for (const item of items.values()) if (item.checked) count++;
    all.checked = count > 0 && count === rows.length;
    all.indeterminate = count > 0 && count < rows.length;
  }
  function set(id: string, value: boolean) {
    if (value) selected.add(id);
    else selected.delete(id);
  }
  for (const { id } of rows) {
    const item = check("Select " + id);
    item.checked = selected.has(id);
    item.onchange = () => {
      set(id, item.checked);
      sync();
      update();
    };
    items.set(id, item);
  }
  all.onchange = () => {
    for (const [id, item] of items) {
      item.checked = all.checked;
      set(id, item.checked);
    }
    update();
  };
  sync();
  return { all, items };
}

export function moveMenu(editor: Drafts, root: boolean, changed: () => void, filter: () => void) {
  const selected = editor.selectedExtensions;
  const menu = el("select", "move-rule");
  menu.setAttribute("aria-label", "Move selected extensions to");
  const hidden = el("span", "hidden-count muted");
  const clear = button(
    "",
    () => {
      selected.clear();
      filter();
      document.getElementById("section-extensions")?.focus({ preventScroll: true });
    },
    "icon",
    "Clear selection",
  );
  clear.append(profileIcon("close"));
  const result = el("output", "move-feedback");
  const actions = div("extension-selection", menu, hidden, clear, result);

  function update(matches: ExtensionRow[]) {
    const moves = ruleMoves(editor.config.extensions, selected, root);
    const total = selected.size;
    const excluded = total - matches.filter((row) => selected.has(row.id)).length;
    hidden.textContent = excluded ? excluded + " hidden" : "";
    clear.hidden = !total;
    menu.disabled = !moves.size;
    explain(
      menu,
      total
        ? total +
            " selected" +
            (excluded ? " · " + hidden.textContent : "") +
            ". Edit rules for all selected extensions, including hidden rows. Save the rules to keep your changes."
        : "Select extensions to edit their rules together. Checkboxes only control Move to. Apply covers the full managed list.",
    );
    const caption = el("option", "", total ? "Move to (" + total + ")" : "Move to");
    caption.value = "";
    caption.disabled = true;
    caption.hidden = true;
    caption.selected = true;
    menu.replaceChildren(caption);
    for (const [key, ids] of moves) {
      const option = el("option", "", ruleLabels[key] + " (" + ids.size + ")");
      option.value = key;
      menu.append(option);
    }
    menu.onchange = () => {
      const to = menu.value as Rule | "clear";
      const ids = moves.get(to);
      if (!ids) return;
      const restore = readingPosition(menu.closest("main"), "data-extension", ids);
      moveRules(editor.config.extensions, ids, to);
      selected.clear();
      changed();
      restore?.(document.querySelector("main")!);
      const feedback = toast(
        "move-result",
        to === "clear"
          ? ids.size + (ids.size === 1 ? " local rule cleared" : " local rules cleared")
          : ids.size + " moved to " + ruleLabels[to],
      );
      document.querySelector(".move-feedback")!.replaceChildren(feedback);
      window.setTimeout(() => feedback.remove(), 3500);
      document
        .querySelector<HTMLButtonElement>(".section-saves .primary")
        ?.focus({ preventScroll: true });
    };
  }
  return { actions, update };
}
