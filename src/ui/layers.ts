import type { Resource } from "../graph.js";
import type { Link } from "../inheritance.js";

export type Filter = "all" | Resource;
// A link crossing multiple levels reserves a narrow pass-through slot on
// each intervening row so its line cannot run underneath a profile card.
type Slot = string | Link;
interface Segment {
  from: Slot;
  to: Slot;
  edge: Link;
}
interface Level {
  nodes: Slot[];
  incoming: Segment[];
}

// Follow each direction separately. Joining the two sets of nodes would
// also include shortcuts between ancestors and descendants that bypass id.
export function treeEdges(links: Link[], filter: Filter, id?: string) {
  const edges = filter === "all" ? links : links.filter((e) => e[filter]);
  if (id === undefined) return edges;
  function reachable(start: string, from: "source" | "target") {
    const to = from === "source" ? "target" : "source";
    const neighbors = new Map<string, string[]>();
    for (const edge of edges) {
      const list = neighbors.get(edge[from]);
      if (list) list.push(edge[to]);
      else neighbors.set(edge[from], [edge[to]]);
    }
    const seen = new Set([start]);
    for (const node of seen) for (const next of neighbors.get(node) ?? []) seen.add(next);
    return seen;
  }
  const upstream = reachable(id, "target");
  const downstream = reachable(id, "source");
  return edges.filter((e) => upstream.has(e.target) || downstream.has(e.source));
}

export function levels(edges: Link[]) {
  const parents = new Map<string, string[]>();
  for (const { source, target } of edges) {
    if (!parents.has(source)) parents.set(source, []);
    if (!parents.has(target)) parents.set(target, []);
    parents.get(target)!.push(source);
  }
  const ranks = new Map<string, number>();
  const rows: Level[] = [];
  while (parents.size) {
    const ready = [...parents].filter(([, ids]) => ids.every((id) => ranks.has(id)));
    if (!ready.length) break;
    for (const [id] of ready) {
      parents.delete(id);
      ranks.set(id, rows.length);
    }
    rows.push({ nodes: ready.map(([id]) => id), incoming: [] });
  }
  for (const edge of edges) {
    const end = ranks.get(edge.target);
    if (end === undefined) continue;
    let from: Slot = edge.source;
    for (let i = ranks.get(edge.source)! + 1; i <= end; i++) {
      const row = rows[i]!;
      const to = i === end ? edge.target : edge;
      if (i !== end) row.nodes.push(to);
      row.incoming.push({ from, to, edge });
      from = to;
    }
  }
  for (const [index, row] of rows.entries()) {
    if (!index) continue;
    const above = rows[index - 1]!.nodes;
    const position = (node: Slot) => {
      const inputs = row.incoming.filter((e) => e.to === node);
      return inputs.reduce((sum, e) => sum + above.indexOf(e.from), 0) / inputs.length;
    };
    row.nodes.sort((a, b) => position(a) - position(b));
    row.incoming.sort(
      (a, b) =>
        row.nodes.indexOf(a.to) - row.nodes.indexOf(b.to) ||
        above.indexOf(a.from) - above.indexOf(b.from),
    );
  }
  return rows;
}
