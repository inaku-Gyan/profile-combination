import type { View } from "../review.js";
import type { Link } from "../inheritance.js";
import {
  alertBox,
  button,
  count,
  div,
  el,
  icon,
  note,
  profileIcon,
  resources,
  svg,
} from "./dom.js";
import { levels, type Filter } from "./layers.js";

type Profile = View["profiles"][number];
type Box = { x: number; y: number; bottom: number; width: number };
type Wire = { from: HTMLElement; to: HTMLElement; label: HTMLElement; edge: Link; end: boolean };

export function treeHint({ tree, profiles, unmanaged }: View) {
  if (tree.edges.length)
    return "Arrows point from a source to its targets. Select a profile to open its details.";
  if (tree.issues.length)
    return "Select the affected profile in the sidebar to review its configuration.";
  if (profiles.some((p) => p.role === "target"))
    return "Select a target, choose Edit definition and add a source under Sources.";
  if (unmanaged.some((p) => !p.shared && !p.problems.length))
    return "Select a profile under Unmanaged, choose Use as a target and save the definition. Then choose Edit definition to add a source.";
  return "Create a profile with its own settings in VS Code, then select Refresh to find it under Unmanaged.";
}

// Connect the measured buttons and labels rather than assuming a fixed font,
// window width or number of sources. The SVG is decorative for screen readers.
function connect(canvas: HTMLElement, wires: Wire[]) {
  const lines = svg("svg", { class: "wires", "aria-hidden": "true" });
  canvas.prepend(lines);
  function draw() {
    const outer = canvas.getBoundingClientRect();
    if (!outer.width) return;
    const boxes = new Map<HTMLElement, Box>();
    for (const { from, to, label } of wires)
      for (const item of [from, to, label]) {
        if (boxes.has(item)) continue;
        const b = item.getBoundingClientRect();
        boxes.set(item, {
          x: b.left - outer.left + b.width / 2,
          y: b.top - outer.top,
          bottom: b.bottom - outer.top,
          width: b.width,
        });
      }
    function port(w: Wire, key: "from" | "to") {
      const box = boxes.get(w[key])!;
      const peers = wires.filter((v) => v[key] === w[key]);
      return (
        box.x +
        (peers.indexOf(w) - (peers.length - 1) / 2) * Math.min(36, box.width / (peers.length + 1))
      );
    }
    const curve = (x: number, y: number, x2: number, y2: number) => {
      const mid = (y + y2) / 2;
      return `M ${x} ${y} C ${x} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
    };
    lines.replaceChildren();
    for (const w of wires) {
      const from = boxes.get(w.from)!,
        to = boxes.get(w.to)!,
        label = boxes.get(w.label)!;
      const x = port(w, "to");
      const path =
        curve(port(w, "from"), from.bottom, label.x, label.y) +
        " " +
        curve(label.x, label.bottom, x, to.y - (w.end ? 5 : 0));
      const group = svg("g", { "data-from": w.edge.source, "data-to": w.edge.target });
      group.append(
        svg("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }),
      );
      if (w.end)
        group.append(svg("path", { d: `M ${x} ${to.y} l -5 -8 h 10 Z`, fill: "currentColor" }));
      lines.append(group);
    }
  }
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  for (const { from, to, label } of wires) for (const el of [from, to, label]) observer.observe(el);
  return () => observer.disconnect();
}

export function treePage(
  state: View,
  selected: string,
  select: (p: Profile) => void,
  filter: Filter,
  change: (f: Filter) => void,
  rebuild: () => void,
) {
  const { tree } = state;
  const profiles = new Map(state.profiles.map((p) => [p.id, p]));
  const options = div("segments");
  options.setAttribute("role", "group");
  options.setAttribute("aria-label", "Show inherited resources");
  for (const [key, label] of [
    ["all", "All"],
    ["settings", "Settings"],
    ["extensions", "Extensions"],
  ] as const) {
    const control = button(label, () => change(key));
    control.setAttribute("aria-pressed", String(filter === key));
    options.append(control);
  }
  const page = el(
    "main",
    "",
    div("line heading", el("h2", "", "Inheritance tree"), options),
    note(treeHint(state)),
  );
  const older = state.profiles.filter((p) => p.stateIssue?.kind === "legacy" && p.canRebuild);
  if (older.length) {
    const versions = new Set(
      older.map((p) => (p.stateIssue?.kind === "legacy" ? "v" + p.stateIssue.version : "")),
    );
    const title = older.length === 1 ? "1 profile has" : older.length + " profiles have";
    page.append(
      div(
        "line alert state-notice",
        div(
          "grow",
          el("strong", "", title + " older sync state (" + [...versions].join(", ") + ")."),
          div(
            "",
            "Apply definitions to update settings and extensions. Rebuild sync state only for profiles that already match.",
          ),
        ),
        button("Rebuild Sync State", rebuild),
      ),
    );
  }
  for (const p of profiles.values()) {
    const issue = p.stateIssue;
    if (issue && !(issue.kind === "legacy" && p.canRebuild))
      page.append(
        div(
          "line alert state-notice",
          div("grow", el("strong", "", p.name + " · "), issue.message),
          button("Review", () => select(p), "", "Review " + p.name),
        ),
      );
  }
  for (const issue of tree.issues) page.append(alertBox(issue));
  const canvas = div("tree-canvas");
  function highlight(id: string) {
    for (const g of canvas.querySelectorAll<SVGGElement>(".wires g"))
      g.classList.toggle("dim", !!id && g.dataset.from !== id && g.dataset.to !== id);
  }
  function card(id: string) {
    const p = profiles.get(id)!;
    const role = p.builtin
      ? "Built-in"
      : p.shared
        ? "Shared"
        : p.role === "root"
          ? "Root"
          : "Target";
    const status =
      p.stateIssue?.kind === "legacy"
        ? "v" + p.stateIssue.version
        : p.stateIssue
          ? "Check state"
          : "";
    const b = button(
      "",
      () => select(p),
      "tree-node" + (id === selected ? " current" : ""),
      ["Open " + p.name, role, status].filter(Boolean).join(" · "),
    );
    b.dataset.node = id;
    b.append(
      profileIcon(p.icon),
      div(
        "grow",
        el("strong", "", p.name),
        el("small", "", role, status ? el("span", "state-label", " · " + status) : ""),
      ),
      icon("chevron"),
    );
    const descriptions = tree.edges
      .filter((e) => e.target === id && (filter === "all" || e[filter]))
      .map((e) => e.order + ". " + profiles.get(e.source)!.name + " · " + resources(e));
    if (descriptions.length)
      b.setAttribute("aria-description", "Sources in order. " + descriptions.join(". "));
    b.onfocus = b.onmouseenter = () => highlight(id);
    b.onblur = b.onmouseleave = () => highlight("");
    return b;
  }
  const rows = levels(tree.edges, filter);
  const wires: Wire[] = [];
  let previous = new Map<string | Link, HTMLElement>();
  for (const row of rows) {
    const nodes = div("tree-row");
    const controls = new Map<string | Link, HTMLElement>();
    for (const slot of row.nodes) {
      const element = typeof slot === "string" ? card(slot) : div("pass-through");
      controls.set(slot, element);
      nodes.append(element);
    }
    if (row.incoming.length) {
      const band = div("tree-row links");
      for (const { edge, from, to } of row.incoming) {
        const end = typeof to === "string";
        const label = end
          ? div("edge-label", count(edge.order), resources(edge))
          : div("pass-through");
        label.title = profiles.get(edge.source)!.name + " → " + profiles.get(edge.target)!.name;
        band.append(label);
        wires.push({ from: previous.get(from)!, to: controls.get(to)!, label, end, edge });
      }
      canvas.append(band);
    }
    canvas.append(nodes);
    previous = controls;
  }
  if (rows.length) {
    const frame = div("tree-frame", canvas);
    frame.setAttribute("role", "region");
    frame.setAttribute("aria-label", "Profile inheritance");
    frame.tabIndex = 0;
    page.append(
      frame,
      note("Numbers show source order for each target. Later sources take priority."),
    );
  } else
    page.append(
      div(
        "tree-empty",
        icon("tree"),
        tree.edges.length ? "No sources provide this resource." : "No inheritance links to show.",
      ),
    );
  if (tree.standalone.length)
    page.append(
      el("h3", "section-title", "Standalone profiles"),
      div("tools", ...tree.standalone.map(card)),
    );
  return { page, disconnect: connect(canvas, wires) };
}
