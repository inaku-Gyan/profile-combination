import { expect, test, vi } from "vite-plus/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  cliArguments,
  cliEnvironment,
  extensionValues,
  inventory,
  operations,
  type Installed,
  type Inventory,
} from "../../src/extensions.js";
import { discover } from "../../src/profiles.js";
import { extensionId } from "../../src/config.js";
import { fixture, sources } from "./fixtures.js";

function ext(id: string, values: Partial<Installed> = {}): Installed {
  return {
    id,
    pack: [],
    requires: [],
    version: "1",
    origin: "gallery",
    verified: true,
    protected: false,
    ...values,
  };
}
const inv = (...list: Installed[]): Inventory => new Map(list.map((e) => [e.id, e]));

test("only gallery IDs enter inherited requirements and local providers are retained", async () => {
  const f = await fixture({ X: {} });
  const names = ["pub.A", "pub.B", "pub.C", "pub.D", extensionId];
  await writeFile(
    join(f.profile("X"), "extensions.json"),
    JSON.stringify(
      names.map((id, i) => ({
        identifier: { id },
        version: "1",
        metadata: { source: ["gallery", "vsix", undefined, "gallery"][i] },
      })),
    ),
  );
  const all = await inventory(f.extensions, f.profile("X"));
  const global = inv(ext("pub.d", { protected: true }));
  const desired = extensionValues(all!, global);
  expect([...desired.keys()]).toEqual(["pub.a"]);
  const add = operations(inv(), global, new Map(), desired);
  expect(add.actions).toEqual([]);
  expect(add.missing).toEqual(["pub.a"]);
  const current = inv(ext("pub.a", { origin: "manual", version: "0.5" }));
  expect(operations(current, global, extensionValues(current, global), desired).actions).toEqual(
    [],
  );
});

test("uninstall preflight checks nested packs, unknown manifests, retained dependencies and protected members", () => {
  const pack = ext("org.pack", { pack: ["org.nested"] }),
    nested = ext("org.nested", { pack: ["org.child"] }),
    child = ext("org.child");
  const all = inv(pack, nested, child);
  const current = extensionValues(all, inv());
  const keep = operations(all, inv(), current, new Map([["org.child", "gallery"]]));
  expect(keep.actions).toEqual([]);
  expect(keep.skipped.get(pack.id)).toContain("org.");
  expect(operations(all, inv(), current, new Map()).actions.map((op) => op.id)).toEqual([
    "org.pack",
    "org.nested",
    "org.child",
  ]);
  for (const retained of [
    ext("org.dep", { requires: ["org.child"] }),
    ext("org.unknown", { verified: false }),
  ]) {
    expect(
      operations(inv(pack, nested, child, retained), inv(), current, new Map()).actions,
    ).toEqual([]);
  }
  expect(
    operations(all, inv(ext(child.id, { protected: true })), current, new Map()).actions,
  ).toEqual([]);
});
test("a local version can still require a dependency after its ID becomes global", () => {
  const tool = ext("org.tool", { version: "2", requires: ["org.dep"] });
  const local = inv(tool, ext("org.dep"));
  const shared = inv(ext(tool.id, { protected: true, applicationScoped: true }));
  const plan = operations(local, shared, extensionValues(local, shared), new Map());
  expect(plan.actions).toEqual([]);
  expect(plan.skipped.get("org.dep")).toContain("org.tool");
});
test("local CLI passes names as one argument, rejects shared, reserved and empty names and strips remote forwarding", async () => {
  const f = await fixture({ a: sources() }, { a: "Test --force" });
  const cat = await discover(f.user),
    p = cat.profiles.get("a")!;
  const run = () => cliArguments(f.user, f.extensions, p, { id: "publisher.ext" });
  expect(run()).toEqual([
    "--user-data-dir=" + f.dir,
    "--extensions-dir=" + f.extensions,
    "--profile=Test --force",
    "--uninstall-extension",
    "publisher.ext",
  ]);
  vi.stubEnv("VSCODE_IPC_HOOK_CLI", "remote");
  expect(cliEnvironment()).not.toHaveProperty("VSCODE_IPC_HOOK_CLI");
  vi.unstubAllEnvs();
  p.sharedExtensions = true;
  expect(run).toThrow();
  p.sharedExtensions = false;
  for (const name of ["", "Default"]) {
    p.name = name;
    expect(run).toThrow();
  }
});
test("only a confirmed missing folder superseded by the same global Marketplace extension is stale", async () => {
  const f = await fixture({ Vue: sources() });
  const id = "oxc.oxc-vscode";
  const uuid = "12345678-1234-4123-8123-123456789abc";
  const stale = {
    identifier: { id, uuid },
    version: "1.63.0",
    relativeLocation: id + "-1.63.0",
    metadata: { id: uuid, source: "gallery", isApplicationScoped: false },
  };
  const file = join(f.profile("Vue"), "extensions.json");
  const shared = ext(id, { version: "1.64.2", uuid, protected: true, applicationScoped: true });
  const candidate = ext("antfu.vite");
  async function plan(overrides: Partial<Installed> = {}) {
    const installed = (await inventory(f.extensions, f.profile("Vue")))!;
    installed.set(candidate.id, candidate);
    const global = inv({ ...shared, ...overrides });
    return operations(installed, global, extensionValues(installed, global), new Map());
  }
  await writeFile(file, JSON.stringify([stale]));
  expect((await plan()).actions).toEqual([{ id: candidate.id }]);
  expect((await plan({ requires: [candidate.id] })).skipped.get(candidate.id)).toContain(
    "Required by " + id,
  );
  for (const change of [
    { applicationScoped: false },
    { origin: "manual" as const },
    { verified: false },
    { uuid: "" },
    { uuid: "00000000-0000-4000-8000-111111111111" },
  ]) {
    const result = await plan(change);
    expect(result.actions).toEqual([]);
    expect(result.skipped.get(candidate.id)).toMatch(/oxc\.oxc-vscode.*1\.63\.0.*missing/i);
  }
  for (const change of [
    { metadata: { id: uuid, source: "vsix" } },
    { identifier: { id, uuid: "inconsistent" } },
    { relativeLocation: "../wrong" },
  ]) {
    await writeFile(file, JSON.stringify([{ ...stale, ...change }]));
    expect((await plan()).actions).toEqual([]);
  }
  await writeFile(file, JSON.stringify([stale]));
  await mkdir(join(f.extensions, stale.relativeLocation));
  expect((await plan()).skipped.get(candidate.id)).toMatch(/1\.63\.0.*Missing package.json/);
});

test("a missing relative location falls back only to a verified local child", async () => {
  const f = await fixture({ W: sources() });
  await f.installed("W", ["a.b"]);
  const location = join(f.extensions, "a.b-1");
  const row = {
    identifier: { id: "a.b" },
    version: "1",
    metadata: { source: "gallery" },
    location: { scheme: "file", path: location },
  };
  async function read(extra: Record<string, unknown>) {
    await writeFile(
      join(f.profile("W"), "extensions.json"),
      JSON.stringify([{ ...row, ...extra }]),
    );
    return [...(await inventory(f.extensions, f.profile("W")))!.values()][0]!;
  }
  expect((await read({})).verified).toBe(true);
  expect((await read({ version: "2" })).problem).toMatch(/Expected version 2, found 1/);
  expect((await read({ identifier: { id: "a.c" } })).problem).toMatch(/ID does not match/);
  for (const extra of [
    { relativeLocation: "../a.b-1" },
    { location: { scheme: "file", path: join(f.dir, "outside") } },
    { location: { scheme: "https", path: location } },
  ])
    expect((await read(extra)).verified).toBe(false);
});

test("remove an external dependent before uninstalling a pack that can take its dependency", () => {
  const all = inv(
    ext("org.pack", { pack: ["org.member"] }),
    ext("org.member"),
    ext("org.user", { requires: ["org.member"] }),
  );
  const plan = operations(all, inv(), extensionValues(all, inv()), new Map());
  expect(plan.actions.map((x) => x.id)).toEqual(["org.user", "org.pack", "org.member"]);
});

test("skip a circular uninstall with no safe starting point", () => {
  const all = inv(ext("org.a", { requires: ["org.b"] }), ext("org.b", { requires: ["org.a"] }));
  const plan = operations(all, inv(), extensionValues(all, inv()), new Map());
  expect(plan.skipped.size).toBeGreaterThan(0);
});
