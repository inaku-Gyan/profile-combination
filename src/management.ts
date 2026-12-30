import { isDeepStrictEqual } from "node:util";
import { check, managedControl, parseSettings, withRole, withoutControls } from "./config.js";
import { bindingKey, ownedBy } from "./graph.js";
import { builtIn, writable, type Profile } from "./profiles.js";
import { fileOf, snapshot, type Snapshot } from "./snapshot.js";
import { bind, locked, replace } from "./writes.js";

export async function enroll(snap: Snapshot, id: string, kind: unknown) {
  const before = snap.catalog.unmanaged?.get(id);
  check(before && (kind === "root" || kind === "target"), "Invalid profile or role.");
  writable(before);
  const { env } = snap;
  await locked(env, async () => {
    const current = await snapshot(env, "manage");
    const p = current.catalog.unmanaged?.get(id);
    check(p && isDeepStrictEqual(p, before), "Profile changed since preview. Refresh first.");
    writable(p);
    const file = fileOf(p);
    check(
      !env.dirty?.(file) && env.buffer?.(file) === undefined,
      "Save or discard pending user settings edits first.",
    );
    await replace(file, p.text, withRole(p.text ?? "{\n}\n", kind), env);
  });
}

// Use the saved declarations, including links hidden by a cycle, an invalid
// rule or a shared extension list. A stale binding alone is not a reference.
export function unmanageStatus(snap: Snapshot, p: Profile) {
  if (p.id === builtIn || p.sharedSettings || p.sharedExtensions) return;
  const dependents: string[] = [];
  const unchecked: string[] = [];
  for (const { p: owner } of snap.items.values()) {
    if (owner === p || owner.id === builtIn || owner.sharedSettings) continue;
    const usesProfile = owner.config.sources.some(
      (s) =>
        ("profile" in s && s.profile === p.name) ||
        ("id" in s && s.id === p.config.id) ||
        snap.bindings[bindingKey(owner.id, s)] === p.id,
    );
    if (usesProfile) dependents.push(owner.id);
    else if (owner.uncertainScope || owner.unsaved) unchecked.push(owner.name);
  }
  let problem = "";
  if (p.identityConflict) problem = "Resolve the duplicate name or custom ID first.";
  else if (p.unsaved) problem = "Save or discard pending user settings edits first.";
  else if (!Object.keys(p.data).some(managedControl))
    problem = "Repair settings.json and refresh before you stop managing this profile.";
  else if (unchecked.length)
    problem =
      "Cannot verify references in " + unchecked.join(", ") + ". Check their settings and refresh.";
  return { dependents, problem };
}

function removable(snap: Snapshot, id: string) {
  const p = snap.items.get(id)?.p;
  const status = p && unmanageStatus(snap, p);
  check(p && status && p.text !== undefined, "Choose a managed profile with independent settings.");
  check(!status.problem, status.problem);
  check(
    !status.dependents.length,
    "Remove this source first from " +
      status.dependents.map((key) => snap.items.get(key)!.p.name).join(", ") +
      ".",
  );
  return { profile: p, text: p.text };
}

export async function unmanage(snap: Snapshot, id: string) {
  const before = removable(snap, id);
  const { env } = snap;
  await locked(env, async () => {
    const current = await snapshot(env, "manage");
    const { profile: p, text: original } = removable(current, id);
    check(
      isDeepStrictEqual(p, before.profile) && isDeepStrictEqual(current.bindings, snap.bindings),
      "Profile or bindings changed. Refresh first.",
    );
    const file = fileOf(p);
    const text = withoutControls(original);
    const remaining = Object.fromEntries(
      Object.entries(p.data).filter(([key]) => !managedControl(key)),
    );
    check(
      isDeepStrictEqual({ ...parseSettings(text) }, remaining),
      "Cannot preserve user settings.",
    );
    const bindings = Object.fromEntries(
      Object.entries(current.bindings).filter(([key]) => !ownedBy(key, id)),
    );
    await replace(file, original, text, env);
    if (!isDeepStrictEqual(bindings, current.bindings)) {
      try {
        await bind(current, bindings);
      } catch (error) {
        // Restore only if nobody has edited the settings since our first write.
        await replace(file, text, original, env);
        throw error;
      }
    }
  });
}
