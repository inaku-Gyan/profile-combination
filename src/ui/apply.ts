import type { View } from "../review.js";
import type { PreviewProgress } from "./checks.js";
import type { extensionBrowser } from "./extensions.js";
import { details, div, el, icon, note, tag } from "./dom.js";

type Plan = View["plans"][number];

export function applyExtensions(
  part: HTMLElement,
  plan: Plan,
  extensions: ReturnType<typeof extensionBrowser>,
  checks?: PreviewProgress,
) {
  const { summary } = plan;
  const pending = new Set(plan.pendingRemovals);
  const skipped = summary.skips.length > 0;
  for (const [action, label] of [
    ["install", "Install"],
    ["pending", checks && !checks.stopped ? "Awaiting dependency checks" : "Unverified"],
    ["uninstall", "Uninstall"],
    ["keep", "Keep"],
  ] as const) {
    const entries = summary.extensions.filter((e) =>
      pending.has(e.id) ? action === "pending" : e.action === action,
    );
    if (!entries.length) continue;
    const group = details(
      plan.id + action,
      (skipped ? "Skipped · " : "") + label,
      entries.length,
      action !== "keep",
    );
    group.classList.add("extension-group");
    for (const entry of entries) {
      const row = div("change");
      row.dataset.anchor = JSON.stringify([plan.id, entry.id]);
      const failure = summary.skips.find((issue) => issue.ids.includes(entry.id));
      const badge = failure
        ? el("span", "warning tag", "Check failed")
        : action === "install" && !entry.version
          ? (checks?.row(entry.id) ?? tag("Not checked"))
          : undefined;
      const info =
        action === "pending"
          ? "Keep or uninstall depends on the missing extensions."
          : entry.reason;
      row.append(
        extensions.entry(entry.id, badge),
        note([entry.version, info].filter(Boolean).join(" · ")),
      );
      if (failure && (action === "install" || failure.ids.length === 1))
        row.append(note(failure.reason));
      if (entry.replacesLocal) row.append(tag("Replaces a local change"));
      group.append(row);
    }
    part.append(group);
  }
}

// Filter only presentation. The counts at confirmation still cover every target.
export function applyFilter() {
  const input = el("input");
  input.type = "search";
  input.placeholder = "Filter by name or ID";
  input.setAttribute("aria-label", "Filter extensions by name or ID");
  const label = el("label", "filter", icon("search"), input);
  const caption = note("");
  function filter(pane: HTMLElement) {
    const query = input.value.trim().toLowerCase();
    let matches = 0;
    for (const group of pane.querySelectorAll<HTMLDetailsElement>(".extension-group")) {
      const links = group.querySelectorAll<HTMLElement>(".extension");
      let shown = 0;
      for (const link of links) {
        const row = link.closest<HTMLElement>(".change") ?? link;
        row.hidden = !link.querySelector(".grow")!.textContent.toLowerCase().includes(query);
        if (!row.hidden) shown++;
      }
      group.hidden = !shown;
      group.querySelector(".count")!.textContent = query
        ? shown + "/" + links.length
        : String(shown);
      if (query && shown) {
        if (group.dataset.beforeFilter === undefined)
          group.dataset.beforeFilter = String(group.open);
        group.open = true;
      } else if (!query && group.dataset.beforeFilter !== undefined) {
        group.open = group.dataset.beforeFilter === "true";
        delete group.dataset.beforeFilter;
      }
      matches += shown;
    }
    caption.hidden = !query;
    caption.textContent =
      (matches ? "Showing " + matches + " matching extensions." : "No matching extensions.") +
      " Apply still includes all reviewed changes.";
  }
  return {
    label,
    caption,
    clear() {
      input.value = "";
    },
    attach(pane: HTMLElement) {
      input.oninput = () => filter(pane);
      filter(pane);
    },
  };
}

// Keep the same visible change (even when it moves between groups) while
// another profile above it gains a dependency or displays a failure.
export function readingPosition(main: HTMLElement | null) {
  if (!main?.scrollTop) return;
  const top = main.getBoundingClientRect().top;
  for (const node of main.querySelectorAll<HTMLElement>("[data-anchor]")) {
    const rect = node.getBoundingClientRect();
    if (rect.bottom <= top || !rect.height) continue;
    const key = node.dataset.anchor;
    return (page: HTMLElement) => {
      for (const next of page.querySelectorAll<HTMLElement>("[data-anchor]")) {
        if (next.dataset.anchor !== key || !next.offsetHeight) continue;
        page.scrollTop += next.getBoundingClientRect().top - rect.top;
        break;
      }
    };
  }
}
