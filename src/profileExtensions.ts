import { reason } from "./config.js";
import type { Installed } from "./extensions.js";
import { trace } from "./graph.js";
import { combine, definition } from "./merge.js";
import { builtIn } from "./profiles.js";
import type { Local, Snapshot } from "./snapshot.js";

// Keep local locations, UUIDs and other installation metadata out of the panel.
function manifest({
  id,
  version,
  origin,
  protected: guarded,
  pack,
  requires,
  verified,
}: Installed): Installed {
  return { id, version, origin, protected: guarded, pack, requires, verified };
}
export function extensionSources(snap: Snapshot, item: Local) {
  const { p } = item;
  const sources: Record<string, string> = {};
  const removed: string[] = [];
  let error = item.extensionIssue;
  try {
    const graph = trace(snap.catalog, p, snap.bindings, "extensions");
    const defs = new Map(
      graph.order.map((profile) => {
        const local = snap.items.get(profile.id)!;
        if (
          profile !== p &&
          (profile.config.root || profile.sharedSettings || profile.sharedExtensions) &&
          local.extensionIssue
        )
          error ||= profile.name + " · " + local.extensionIssue;
        return [profile.id, definition(snap, local, "extensions")];
      }),
    );
    const { values, by } = combine(graph, defs, snap.globalExtensions);
    for (const [id, provider] of by) {
      if (values.has(id)) sources[id] = snap.items.get(provider)!.p.name;
      else removed.push(id);
    }
  } catch (e) {
    error ||= reason(e);
  }
  return { sources, removed, error, installed: [...item.installed.values()].map(manifest) };
}
export function providedExtensions(snap: Snapshot) {
  return {
    builtin: [...(snap.env.builtin ?? [])],
    protected: [...snap.items.get(builtIn)!.installed.values()]
      .filter((e) => e.protected)
      .map(manifest),
    ignored: snap.catalog.globalIgnore.extensions,
  };
}
