import { createHash } from "node:crypto";
import { check, object, refKey, type Source } from "./config.js";
import { lookup, type Catalog, type Profile } from "./profiles.js";

export type Digests = Record<string, string>;
export type Units = Map<string, unknown>;
export type Resource = "settings" | "extensions";
export type Bindings = Record<string, string>;

export function fingerprint(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, v: unknown) =>
    object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(canonical).digest("base64url");
}
export function setting(key: string) {
  return key.startsWith("[");
}
export function digests(units: Units): Digests {
  return Object.fromEntries(
    [...units].map(([key, value]) => [key, setting(key) ? fingerprint(value) : "installed"]),
  );
}
export function differences(previous: Digests, current: Digests) {
  return [...new Set([...Object.keys(previous), ...Object.keys(current)])].filter(
    (k) => previous[k] !== current[k],
  );
}

export type Edge = { source: Source; profile: Profile };
export type Graph = {
  root: Profile;
  parents: Map<string, Edge[]>;
  order: Profile[];
  bindings: Bindings;
};
export function bindingKey(id: string, source: Source) {
  return JSON.stringify([id, refKey(source)]);
}

export function trace(catalog: Catalog, root: Profile, saved: Bindings = {}): Graph {
  const parents = new Map<string, Edge[]>();
  const path: Profile[] = [];
  const order: Profile[] = [];
  const bindings: Bindings = {};
  function visit(p: Profile) {
    check(
      !path.includes(p),
      "Circular inheritance: " + [...path, p].map((n) => n.name).join(" → "),
    );
    if (parents.has(p.id)) return;
    check(!p.problems.length, p.name + ": " + p.problems.join(" "));
    path.push(p);
    const list: Edge[] = [];
    parents.set(p.id, list);
    for (const source of p.config.sources) {
      const profile = lookup(catalog, source);
      const key = bindingKey(p.id, source);
      check(
        !saved[key] || saved[key] === profile.id,
        "Profile identity changed. Rebind " + refKey(source) + " in " + p.name + ".",
      );
      check(
        !list.some((e) => e.profile === profile),
        "Duplicate source in " + p.name + ": " + profile.name,
      );
      bindings[key] = profile.id;
      list.push({ source, profile });
      visit(profile);
    }
    path.pop();
    order.push(p);
  }
  visit(root);
  return { root, parents, order, bindings };
}

// Postorder preserves the source order without replaying diamond ancestors.
export function layers(graph: Graph, resource: Resource) {
  const seen = new Set<string>();
  const result: Profile[] = [];
  function visit(p: Profile) {
    if (seen.has(p.id)) return;
    seen.add(p.id);
    if (!(resource === "extensions" && p.sharedExtensions))
      for (const edge of graph.parents.get(p.id) ?? [])
        if (edge.source[resource]) visit(edge.profile);
    if (p !== graph.root) result.push(p);
  }
  visit(graph.root);
  return result;
}

export interface Conflict {
  path: string[];
  upstream: string[];
  downstream: string[];
}

// Check ancestry across resources, even if a particular edge only carries settings.
export function conflicts(graph: Graph, changed: Map<string, string[]>): Conflict[] {
  const result: Conflict[] = [];
  for (const child of graph.order) {
    const downstream = changed.get(child.id);
    if (!downstream?.length) continue;
    const seen = new Set<string>();
    function visit(node: Profile, path: string[]) {
      for (const { profile: p } of graph.parents.get(node.id) ?? []) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        const ids = [p.id, ...path];
        const upstream = changed.get(p.id);
        if (upstream?.length) result.push({ path: ids, upstream, downstream: downstream! });
        visit(p, ids);
      }
    }
    visit(child, [child.id]);
  }
  return result;
}
