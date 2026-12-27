import { reason } from "./config.js";
import { resolveSource, type Bindings } from "./graph.js";
import { role, type Catalog } from "./profiles.js";

export interface Link {
  source: string;
  target: string;
  order: number;
  settings: boolean;
  extensions: boolean;
}

// Resolve each direct reference independently. A broken branch blocks writes
// but should not hide the rest of the graph in the manager.
export function inheritance(catalog: Catalog, bindings: Bindings) {
  const edges: Link[] = [];
  const parents = new Map<string, Set<string>>();
  const issues: string[] = [];
  const standalone: string[] = [];
  const connected = new Set<string>();
  for (const p of catalog.profiles.values()) {
    if (p.problems.length) {
      issues.push(p.name + " · " + p.problems.join(" "));
      continue;
    }
    if (role(p) === "inactive" || role(p) === "shared") continue;
    const seen = new Set<string>();
    parents.set(p.id, seen);
    p.config.sources.forEach((source, index) => {
      try {
        const from = resolveSource(catalog, p, source, bindings);
        if (seen.has(from.id)) throw new Error("Duplicate source " + from.name + ".");
        seen.add(from.id);
        const extensions = source.extensions && !p.sharedExtensions;
        if (!extensions && !source.settings) return;
        connected.add(p.id);
        connected.add(from.id);
        edges.push({
          source: from.id,
          target: p.id,
          order: index + 1,
          settings: source.settings,
          extensions,
        });
      } catch (error) {
        issues.push(p.name + " · Source " + (index + 1) + " · " + reason(error));
      }
    });
  }
  for (const [id, sources] of parents) {
    const p = catalog.profiles.get(id)!;
    // An extensions-only reference cannot supply a profile sharing Default's
    // extension list. Keep that target visible even without any active edges.
    if (!connected.has(id) && sources.size === p.config.sources.length) standalone.push(id);
  }
  // Remove only edges inside a cycle. A valid edge out of that component
  // can still be shown. Cross-resource cycles are invalid before filtering.
  const circular = new Set<string>();
  const valid = edges.filter((edge) => {
    const ancestors = new Set([edge.source]);
    for (const id of ancestors) {
      if (id === edge.target) {
        circular.add(id);
        return false;
      }
      for (const parent of parents.get(id) ?? []) ancestors.add(parent);
    }
    return true;
  });
  if (circular.size)
    issues.push(
      "Circular inheritance involving " +
        [...circular].map((id) => catalog.profiles.get(id)!.name).join(", ") +
        ". Fix the sources to show these links.",
    );
  return { edges: valid, issues, standalone };
}
