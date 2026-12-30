import { mkdir, open, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { check } from "./config.js";
import { fingerprint, type Bindings, type Resource } from "./graph.js";
import { builtIn, checkDir, readOptional } from "./profiles.js";
import { bindingPath, stamp, type Environment, type Snapshot } from "./snapshot.js";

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
