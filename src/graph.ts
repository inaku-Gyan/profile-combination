import { createHash } from "node:crypto";
import { check, object, refKey, type Source } from "./config.js";
import { lookup, role, type Catalog, type Profile } from "./profiles.js";

import { setting } from "./identifiers.js";
export { setting };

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
  resource?: Resource;
  parents: Map<string, Edge[]>;
  order: Profile[];
  bindings: Bindings;
};
export function bindingKey(id: string, source: Source) {
  return JSON.stringify([id, refKey(source)]);
}
export function ownedBy(key: string, id: string) {
  return key.startsWith("[" + JSON.stringify(id) + ",");
}

export function resolveSource(catalog: Catalog, owner: Profile, source: Source, saved: Bindings) {
  const profile = lookup(catalog, source);
  check(role(profile) !== "inactive", "Declare " + profile.name + " as a root or a target first.");
  const key = bindingKey(owner.id, source);
  check(
    !saved[key] || saved[key] === profile.id,
    "Profile identity changed. Rebind " + refKey(source) + " in " + owner.name + ".",
  );
  return profile;
}

export function trace(
  catalog: Catalog,
  root: Profile,
  saved: Bindings = {},
  resource?: Resource,
): Graph {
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
      if (resource && (!source[resource] || (resource === "extensions" && p.sharedExtensions)))
        continue;
      const profile = resolveSource(catalog, p, source, saved);
      check(
        !list.some((e) => e.profile === profile),
        "Duplicate source in " + p.name + ": " + profile.name,
      );
      bindings[bindingKey(p.id, source)] = profile.id;
      list.push({ source, profile });
      visit(profile);
    }
    path.pop();
    order.push(p);
  }
  visit(root);
  return { root, parents, order, bindings, ...(resource && { resource }) };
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
  if (!graph.resource || resource === graph.resource) visit(graph.root);
  return result;
}

export interface Conflict {
  path: string[];
  key: string;
}

// Follow only edges which can actually deliver this resource, including diamonds.
export function pathFrom(graph: Graph, origin: string, resource: Resource) {
  const seen = new Set<string>();
  function walk(p: Profile): string[] | undefined {
    if (p.id === origin) return [p.id];
    if (seen.has(p.id) || (resource === "extensions" && p.sharedExtensions)) return;
    seen.add(p.id);
    for (const edge of graph.parents.get(p.id) ?? []) {
      if (!edge.source[resource]) continue;
      const path = walk(edge.profile);
      if (path) return [...path, p.id];
    }
  }
  return walk(graph.root);
}
