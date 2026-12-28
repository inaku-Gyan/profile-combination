import { extensionId, setting } from "./identifiers.js";
import type { Installed, Inventory } from "./extensions.js";
import type { Units } from "./graph.js";

export type Probes = ReadonlyMap<string, Installed | string>;
export type Probe = (id: string) => Promise<Installed>;
export interface Inputs {
  installed: Inventory;
  global: Inventory;
  ignored: ReadonlySet<string>;
  builtin: ReadonlySet<string> | undefined;
  probes: Probes;
}
export interface Requirement {
  kind: "dependency" | "member";
  parent: string;
}
export interface Expansion {
  ids: Set<string>;
  reasons: Map<string, Requirement[]>;
  problems: Map<string, string>;
  contradictions: Map<string, string>;
  installs: Installed[];
}

// Read manifests for the target, never a different version from a source.
// Only walk edges reachable from a positive requirement.
export function expand(
  input: Inputs,
  direct: Iterable<string>,
  removed: ReadonlySet<string>,
): Expansion {
  const { installed, global, ignored, builtin, probes } = input;
  const ids = new Set<string>(),
    reasons = new Map<string, Requirement[]>(),
    problems = new Map<string, string>(),
    contradictions = new Map<string, string>();
  const installs: Installed[] = [];
  const visiting = new Set<string>();
  function visit(id: string, chain: string[], kind?: Requirement["kind"]) {
    const local = installed.get(id);
    if (kind === "dependency" && removed.has(id)) {
      contradictions.set(
        id,
        "Required dependency " + [...chain, id].join(" → ") + " is blocked by extensions.remove.",
      );
      return;
    }
    if (
      removed.has(id) ||
      id === extensionId ||
      builtin?.has(id) ||
      global.get(id)?.protected ||
      local?.protected
    )
      return;
    if (ignored.has(id)) {
      if (kind === "dependency" && !local)
        problems.set(
          id,
          chain.join(" → ") +
            " requires ignored " +
            id +
            ". Install it manually or change the ignore rule.",
        );
      return;
    }
    if (kind) {
      const list = reasons.get(id) ?? [];
      list.push({ parent: chain.at(-1)!, kind });
      reasons.set(id, list);
    }
    if (ids.has(id)) {
      if (!local && kind === "dependency" && visiting.has(id))
        problems.set(
          id,
          "Cannot safely install a circular dependency: " + [...chain, id].join(" → "),
        );
      return;
    }
    ids.add(id);
    const item = local ?? probes.get(id);
    if (!item) return;
    if (typeof item === "string") {
      problems.set(id, item);
      return;
    }
    if (
      !local &&
      (!item.verified ||
        item.origin !== "gallery" ||
        item.protected ||
        item.applicationScoped ||
        item.id !== id ||
        item.preRelease ||
        item.pinned)
    ) {
      problems.set(id, "Cannot verify a stable, profile-only Marketplace install of " + id + ".");
      return;
    }
    if (!item.verified || item.origin !== "gallery") return;
    visiting.add(id);
    for (const next of item.requires) visit(next, [...chain, id], "dependency");
    visiting.delete(id);
    if (!local) installs.push(item);
    for (const next of item.pack) visit(next, [...chain, id], "member");
  }
  for (const id of direct) if (!setting(id)) visit(id, []);
  return { ids, reasons, problems, contradictions, installs };
}

// Omit a new personal requirement only if retained roots prove it redundant.
// Keep cycles without a known root, and never fold an explicit user choice.
export function redundant(
  input: Inputs,
  own: Units,
  fixed: ReadonlySet<string>,
  upstream: Units,
  removed: ReadonlySet<string>,
) {
  const candidates = [...own.keys()].filter((k) => !setting(k) && !fixed.has(k));
  if (!candidates.length) return [];
  const direct = new Set([...upstream.keys(), ...own.keys()].filter((k) => !setting(k)));
  const all = expand(input, direct, removed);
  const maybe = candidates.filter((k) => all.reasons.has(k));
  for (const k of maybe) direct.delete(k);
  const known = expand(input, direct, removed);
  return maybe.filter((k) => known.ids.has(k));
}
