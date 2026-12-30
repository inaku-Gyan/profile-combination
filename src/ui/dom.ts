/// <reference lib="dom" />
import mapping from "@vscode/codicons/src/template/mapping.json" with { type: "json" };

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  ...nodes: (Node | string)[]
) {
  const element = document.createElement(tag);
  element.className = cls;
  element.append(...nodes);
  return element;
}
export const div = (cls: string, ...nodes: (Node | string)[]) => el("div", cls, ...nodes);
export const text = (v: string) => el("span", "", v);
export const note = (v: string) => div("note", v);
export const alertBox = (v: string) => div("alert", v);
export const tag = (v: string) => el("span", "tag", v);
export function explain<T extends HTMLElement>(node: T, message: string) {
  node.title = message;
  const control = node instanceof HTMLLabelElement ? (node.control ?? node) : node;
  control.setAttribute("aria-description", message);
  return node;
}
export function button(label: string, run: () => void, cls = "", title = label) {
  const b = el("button", cls, label);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", run);
  return b;
}
export function checkbox(
  label: string,
  checked: boolean,
  run: (v: boolean) => void,
  disabled = false,
) {
  const input = el("input");
  input.type = "checkbox";
  input.checked = checked;
  input.disabled = disabled;
  input.onchange = () => run(input.checked);
  return el("label", "check", input, text(label));
}
const icons = {
  close: "m5 5 14 14M19 5 5 19",
  display: "M2 4h20v13H2z M8 21h8 M12 17v4",
  validate: "m4 12 5 5L20 6",
  refresh: "M20 4v6h-6 M4 20v-6h6 M20 10a8 8 0 0 0-15-2 M4 14a8 8 0 0 0 15 2",
  root: "M10 3h4v4h-4z M12 7v5H5v5m7-5h7v5 M3 17h4v4H3z M17 17h4v4h-4z",
  tree: "M9 2h6v5H9z M12 7v5m-8 5v-5h16v5M12 12v5 M2 17h4v5H2z M10 17h4v5h-4z M18 17h4v5h-4z",
  profile: "M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M4 21a8 7 0 0 1 16 0",
  chevron: "m9 5 7 7-7 7",
  arrow: "M3 12h17m-6-6 6 6-6 6",
  json: "M8 3Q5 3 5 6v3q0 3-3 3 3 0 3 3v3q0 3 3 3 M16 3q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3",
  edit: "m4 15 12-12q1-1 2 0l3 3q1 1 0 2L9 20l-6 1z M14 5l5 5",
  search: "M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0 M15 15l6 6",
  external: "M14 4h6v6m0-6L10 14M10 5H4v15h15v-6",
  extension: "M3 4h7v7H3z M3 14h7v7H3z M13 14h7v7h-7z M13 7l4-4 4 4-4 4z",
};
export function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}
export function icon(key: keyof typeof icons) {
  const shape = svg("svg", { class: "glyph", viewBox: "0 0 24 24", "aria-hidden": "true" });
  shape.append(svg("path", { d: icons[key] }));
  return shape;
}

export function toast(
  kind: "alert" | "activity" | "success" | "move-result",
  message: string,
  onDismiss?: () => void,
) {
  const row = el("span", "toast " + kind, el("span", "grow", message));
  const close = button(
    "",
    () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      onDismiss?.();
      next?.querySelector<HTMLButtonElement>(".dismiss")?.focus({ preventScroll: true });
    },
    "icon dismiss",
    "Dismiss notification",
  );
  close.append(icon("close"));
  close.setAttribute("aria-description", message);
  row.append(close);
  return row;
}

// Use only glyphs from the bundled font, including Codicon aliases such as zap.
const glyphs = new Map<string, string>();
for (const [code, ids] of Object.entries(mapping))
  for (const id of ids) glyphs.set(id, String.fromCodePoint(Number(code)));

export function profileGlyph(id: string | undefined) {
  // VS Code's settings-view-bar-icon and unassigned profiles use the same gear.
  return glyphs.get(id ?? "") ?? glyphs.get("settings-gear")!;
}

export function profileIcon(id: string | undefined) {
  const node = el("span", "glyph profile-icon", profileGlyph(id));
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function groupInfo(summary: HTMLElement, message: string) {
  const info = profileIcon("info");
  info.classList.add("group-info");
  info.title = message;
  info.onclick = (event) => event.preventDefault();
  summary.setAttribute("aria-description", message);
  summary.append(info);
}

export function action(
  key: keyof typeof icons,
  label: string,
  run: () => void,
  cls = "",
  title = label,
) {
  const node = button(label, run, cls, title);
  node.prepend(icon(key));
  return node;
}
export function count(n: number) {
  return el("span", "count", String(n));
}
export function resources(s: { settings: boolean; extensions: boolean }) {
  return s.settings && s.extensions
    ? "Settings + Extensions"
    : s.settings
      ? "Settings"
      : "Extensions";
}

const expanded = new Map<string, boolean>();
export function rememberExpansion(node: HTMLDetailsElement) {
  const summary = node.querySelector("summary")!;
  expanded.set(summary.dataset.group!, node.open);
}
export function details(id: string, label: string, size?: number, show = false) {
  const node = el("details");
  node.open = expanded.get(id) ?? show;
  const summary = el("summary", "", icon("chevron"), label);
  if (size !== undefined) summary.append(count(size));
  summary.dataset.group = id;
  node.append(summary);
  node.ontoggle = () => {
    if (node.isConnected && node.dataset.beforeFilter === undefined) rememberExpansion(node);
  };
  return node;
}

// Preserve a visible row across a full redraw. During batch edits, skip the
// rows being moved so scrolling doesn't follow them into another group.
export function readingPosition(
  main: HTMLElement | null,
  attribute = "data-anchor",
  skip?: ReadonlySet<string>,
) {
  if (!main) return;
  const documentScroll = getComputedStyle(main).overflowY === "visible";
  if (!(documentScroll ? window.scrollY : main.scrollTop)) return;
  const frame = main.getBoundingClientRect();
  const top =
    main.querySelector(".section-navigation")?.getBoundingClientRect().bottom ??
    Math.max(0, frame.top);
  for (const node of main.querySelectorAll<HTMLElement>("[" + attribute + "]")) {
    const key = node.getAttribute(attribute)!;
    if (skip?.has(key)) continue;
    const rect = node.getBoundingClientRect();
    if (rect.bottom <= top || !rect.height) continue;
    if (rect.top >= Math.min(window.innerHeight, frame.bottom)) return;
    return (page: HTMLElement) => {
      const next = page.querySelector<HTMLElement>("[" + attribute + '="' + CSS.escape(key) + '"]');
      const scroller = documentScroll ? document.documentElement : page;
      if (next?.offsetHeight) scroller.scrollTop += next.getBoundingClientRect().top - rect.top;
    };
  }
}
