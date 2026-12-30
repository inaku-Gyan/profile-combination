import { mkdir, open, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { check } from "./config.js";
import { fingerprint, type Bindings, type Resource } from "./graph.js";
import { builtIn, checkDir, readOptional } from "./profiles.js";
import {
  bindingPath,
  refreshApplication,
  stamp,
  type Environment,
  type Snapshot,
} from "./snapshot.js";

export class ProtectionChanged extends Error {
  readonly env: Environment;
  constructor(env: Environment) {
    super("Settings protection changed. Review the updated settings before trying again.");
    this.env = env;
  }
}

// Run inside the writing lock, including for single-profile native diffs
// that do not have a downstream plan ID.
export async function verifyProtection(env: Environment) {
  if (!env.readApplication) return;
  const latest = await refreshApplication(env);
  if (!isDeepStrictEqual(new Set(env.application), new Set(latest.application)))
    throw new ProtectionChanged(latest);
}

export async function bind(old: Snapshot, bindings: Bindings) {
  const path = bindingPath(old.env);
  const before = await readOptional(path);
  check(
    fingerprint(JSON.parse(before ?? "{}")) === fingerprint(old.bindings),
    "Bindings changed in another window.",
  );
  await replace(path, before, JSON.stringify(bindings), old.env);
}

export async function replace(
  path: string,
  old: string | undefined,
  text: string,
  env: Environment,
) {
  if (old === text) return;
  const temp = path + "." + randomUUID() + ".tmp";
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    check(
      !env.dirty?.(path) && (await readOptional(path)) === old,
      "Settings changed after preview. Refresh and try again.",
    );
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
export async function locked<T>(env: Environment, work: () => Promise<T>) {
  await mkdir(env.storage, { recursive: true });
  await checkDir(env.storage);
  const path = join(env.storage, "writing.lock");
  const file = await open(path, "wx", 0o600).catch(() => {
    throw new Error("Another profile update is in progress. Check " + path);
  });
  try {
    return await work();
  } finally {
    await file.close();
    await unlink(path);
  }
}
export function verify(expected: Snapshot, now: Snapshot, ids: string[], resource?: Resource) {
  check(
    fingerprint(expected.bindings) === fingerprint(now.bindings),
    "Profile bindings changed. Refresh first.",
  );
  for (const id of new Set([builtIn, ...ids])) {
    const a = expected.items.get(id),
      b = now.items.get(id);
    check(
      a && b && stamp(a, resource) === stamp(b, resource) && !b.p.problems.length,
      (a?.p.name ?? id) + " changed since preview. Refresh first.",
    );
  }
}
