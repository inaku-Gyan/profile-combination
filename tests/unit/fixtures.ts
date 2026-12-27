import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vite-plus/test";
import { parseSettings, type Source } from "../../src/config.js";
import { apply } from "../../src/apply.js";
import { preview, type Request } from "../../src/plan.js";
import { snapshot, type Environment } from "../../src/snapshot.js";

export async function execute(env: Environment, request: Request = {}) {
  const snap = await snapshot(env),
    batch = preview(snap, request);
  if (batch.errors.size || batch.pending)
    throw new Error(JSON.stringify({ errors: [...batch.errors], conflicts: batch.conflicts }));
  const report = await apply(snap, batch);
  if (report.some((r) => !r.ok)) throw new Error(JSON.stringify(report));
  return batch;
}
const temp: string[] = [];
afterEach(async () => {
  for (const dir of temp.splice(0)) await rm(dir, { force: true, recursive: true });
});
export const root = { "profileCombination.root": true };
export const source = (profile: string, settings = true, extensions = false): Source => ({
  profile,
  settings,
  extensions,
});
export const sources = (...names: string[]) => ({
  "profileCombination.sources": names.map((n) => source(n)),
});
export async function fixture(data: Record<string, unknown>, names: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "profile-combination-"));
  temp.push(dir);
  const user = join(dir, "User");
  const extensions = join(dir, "extensions");
  const registry = join(user, "globalStorage", "storage.json");
  await mkdir(join(user, "globalStorage"), { recursive: true });
  await mkdir(extensions);
  await writeFile(join(extensions, "extensions.json"), "[]");
  const profile = (id: string) => (id === "Default" ? user : join(user, "profiles", id));
  const path = (id: string) => join(profile(id), "settings.json");
  const put = async (id: string, value: unknown) => {
    await mkdir(profile(id), { recursive: true });
    await writeFile(path(id), typeof value === "string" ? value : JSON.stringify(value));
    if (id !== "Default")
      await writeFile(join(profile(id), "extensions.json"), "[]", { flag: "wx" }).catch(
        (e: NodeJS.ErrnoException) => {
          if (e.code !== "EEXIST") throw e;
        },
      );
  };
  const installed = async (id: string, ids: string[], global = false) => {
    const rows = await Promise.all(
      ids.map(async (name) => {
        const [publisher, entry] = name.split(".");
        const relativeLocation = name + "-1";
        await mkdir(join(extensions, relativeLocation), { recursive: true });
        await writeFile(
          join(extensions, relativeLocation, "package.json"),
          JSON.stringify({ publisher, name: entry, version: "1" }),
        );
        return {
          identifier: { id: name },
          version: "1",
          relativeLocation,
          metadata: { isApplicationScoped: global, source: "gallery" },
        };
      }),
    );
    await writeFile(
      join(id === "Default" ? extensions : profile(id), "extensions.json"),
      JSON.stringify(rows),
    );
  };
  const get = async (id: string) => parseSettings(await readFile(path(id), "utf8"));
  const entries = Object.keys(data)
    .filter((id) => id !== "Default")
    .map((location) => ({ location, name: names[location] ?? location }));
  for (const [id, value] of Object.entries(data)) await put(id, value);
  const register = (all: unknown) => writeFile(registry, JSON.stringify({ userDataProfiles: all }));
  await register(entries);
  return {
    env: { user, extensions, storage: join(user, "globalStorage", "local") },
    dir,
    user,
    profile,
    extensions,
    entries,
    register,
    installed,
    put,
    get,
    path,
    registry,
  };
}
