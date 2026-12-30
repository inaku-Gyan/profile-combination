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
import { treeViewport, type TreePosition } from "./treeViewport.js";
import { roleLabel } from "./management.js";
import { levels, treeEdges, type Filter } from "./layers.js";

type Profile = View["profiles"][number];
type Box = { x: number; y: number; bottom: number; width: number };
type Wire = {
  from: HTMLElement;
  to: HTMLElement;
  label: HTMLElement;
  edge: Link;
  end: boolean;
  group: SVGGElement;
};

export function treeHint({ tree, profiles, unmanaged }: View) {
  if (tree.edges.length)
    return "Arrows point from a source to its targets. Select a profile to open its details.";
  if (tree.issues.length)
    return "Select the affected profile in the sidebar to review its configuration.";
  if (profiles.some((p) => p.role === "target"))
    return "Select a target, add a source under Metadata and select Save metadata.";
  if (unmanaged.some((p) => !p.shared && !p.sharedExtensions && !p.problems.length))
    return "Select a profile under Unmanaged, choose Use as a target and click Start managing. Then add a source under Metadata.";
  return "Create a profile with its own settings and extensions in VS Code, then select Refresh to find it under Unmanaged.";
}

// Connect the measured buttons and labels rather than assuming a fixed font,
// window width or number of sources. The SVG is decorative for screen readers.
function connect(canvas: HTMLElement, wires: Wire[]) {
  const lines = svg("svg", { class: "wires", "aria-hidden": "true" });
  lines.append(...wires.map((w) => w.group));
  canvas.prepend(lines);
  function draw() {
    const outer = canvas.getBoundingClientRect();
    if (!outer.width) return;
    const scale = Number(canvas.style.scale) || 1;
    const boxes = new Map<HTMLElement, Box>();
    for (const { from, to, label } of wires)
      for (const item of [from, to, label]) {
        if (boxes.has(item)) continue;
        const b = item.getBoundingClientRect();
        boxes.set(item, {
          x: (b.left - outer.left + b.width / 2) / scale,
          y: (b.top - outer.top) / scale,
          bottom: (b.bottom - outer.top) / scale,
          width: b.width / scale,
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
    for (const w of wires) {
      const from = boxes.get(w.from)!,
        to = boxes.get(w.to)!,
        label = boxes.get(w.label)!;
      const x = port(w, "to");
      const path =
        curve(port(w, "from"), from.bottom, label.x, label.y) +
        " " +
        curve(label.x, label.bottom, x, to.y - (w.end ? 5 : 0));
      const { group } = w;
      group.replaceChildren(
        svg("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }),
      );
      if (w.end)
        group.append(svg("path", { d: `M ${x} ${to.y} l -5 -8 h 10 Z`, fill: "currentColor" }));
    }
  }
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  for (const { from, to, label } of wires) for (const el of [from, to, label]) observer.observe(el);
  return () => observer.disconnect();
}

export type TreeView = { filter: Filter; position?: TreePosition };

export function inheritanceTree(
  state: View,
  view: TreeView,
  select: (p: Profile) => void,
  render: () => void,
  profile?: Profile,
) {
  const { tree } = state;
  const profiles = new Map(state.profiles.map((p) => [p.id, p]));
  const edges = treeEdges(tree.edges, view.filter, profile?.id);
  const options = div("segments");
  options.setAttribute("role", "group");
  options.setAttribute("aria-label", "Show inherited resources");
  for (const [key, label] of [
    ["all", "All"],
    ["settings", "Settings"],
    ["extensions", "Extensions"],
  ] as const) {
    const control = button(label, () => {
      if (view.filter === key) return;
      view.filter = key;
      delete view.position;
      render();
    });
    control.setAttribute("aria-label", "Filter inheritance · " + label);
    control.setAttribute("aria-pressed", String(view.filter === key));
    options.append(control);
  }
  const page = profile ? el("section", "profile-tree") : el("main");
  const tools = div("tools", options);
  const heading = div("line heading", el(profile ? "h3" : "h2", "", "Inheritance tree"), tools);
  page.append(heading);
  if (!profile) {
    page.append(note(treeHint(state)));
    for (const issue of tree.issues) page.append(alertBox(issue));
  } else if (edges.length) {
    page.append(
      note("Saved paths through " + profile.name + ". Select another profile to open its details."),
    );
  } else {
    page.append(
      note(
        view.filter === "all"
          ? "No saved inheritance links for this profile."
          : "No " + view.filter + " links for this profile.",
      ),
    );
  }

  const canvas = div("tree-canvas");
  const wires: Wire[] = [];
  let hovered: string | undefined;
  let focused: string | undefined;
  function highlight() {
    const id = hovered ?? focused;
    const path = id === undefined ? undefined : new Set(treeEdges(edges, "all", id));
    for (const { edge, group, label } of wires) {
      const active = path?.has(edge);
      group.classList.toggle("dim", active === false);
      group.classList.toggle("traced", active === true);
      label.classList.toggle("traced", active === true);
    }
  }
  function card(id: string) {
    const p = profiles.get(id)!;
    const current = id === profile?.id;
    const role = roleLabel(p);
    const b = button(
      "",
      () => {
        if (!current) select(p);
      },
      "tree-node",
      (current ? "Viewing " : "Open ") + p.name + " · " + role,
    );
    b.dataset.node = id;
    const details = el("small", "", role);
    details.dataset.profileLabel = id;
    b.append(profileIcon(p.icon), div("grow", el("strong", "", p.name), details));
    if (current) {
      b.setAttribute("aria-current", "page");
      b.setAttribute("aria-disabled", "true");
    } else b.append(icon("chevron"));
    const descriptions = edges
      .filter((e) => e.target === id)
      .map((e) => e.order + ". " + profiles.get(e.source)!.name + " · " + resources(e));
    if (descriptions.length)
      b.setAttribute("aria-description", "Sources in order. " + descriptions.join(". "));
    b.onmouseenter = () => {
      hovered = id;
      highlight();
    };
    b.onmouseleave = () => {
      hovered = undefined;
      highlight();
    };
    b.onfocus = () => {
      if (!b.matches(":focus-visible")) return;
      focused = id;
      hovered = undefined;
      highlight();
    };
    b.onblur = () => {
      focused = undefined;
      highlight();
    };
    return b;
  }
  const rows = levels(edges);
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
        const group = svg("g", { "data-from": edge.source, "data-to": edge.target });
        wires.push({ from: previous.get(from)!, to: controls.get(to)!, label, end, edge, group });
      }
      canvas.append(band);
    }
    canvas.append(nodes);
    previous = controls;
  }
  if (!rows.length && profile) canvas.append(div("tree-row", card(profile.id)));
  let viewport: ReturnType<typeof treeViewport> | undefined;
  if (rows.length || profile) {
    viewport = treeViewport(canvas, (view.position ??= { percent: 100 }));
    tools.append(viewport.controls);
    page.append(viewport.frame);
    if (rows.length)
      page.append(
        note("Drag to pan. Use Ctrl + scroll to zoom. Higher source numbers take priority."),
      );
  } else
    page.append(
      div(
        "tree-empty",
        icon("tree"),
        tree.edges.length ? "No sources provide this resource." : "No inheritance links to show.",
      ),
    );
  if (!profile && tree.standalone.length)
    page.append(
      el("h3", "section-title", "Standalone profiles"),
      div("tools", ...tree.standalone.map(card)),
    );
  const disconnect = connect(canvas, wires);
  return {
    page,
    disconnect: () => {
      viewport?.disconnect();
      disconnect();
    },
  };
}
