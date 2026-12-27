import { expect, test, vi } from "vite-plus/test";
import { writeFile } from "node:fs/promises";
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
import { fixture } from "./fixtures.js";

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

test("only gallery installs, no switch for existing installs and shared items never enter the union", async () => {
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
  expect([...desired.keys()]).toEqual(["pub.a", "pub.b", "pub.c"]);
  const add = operations(inv(), global, new Map(), desired);
  expect(add.actions).toEqual([{ id: "pub.a", install: true }]);
  expect(add.skipped.size).toBe(2);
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
  const f = await fixture({ a: {} }, { a: "Test --force" });
  const cat = await discover(f.user),
    p = cat.profiles.get("a")!;
  const run = () => cliArguments(f.user, f.extensions, p, { id: "publisher.ext", install: true });
  expect(run()).toEqual([
    "--user-data-dir=" + f.dir,
    "--extensions-dir=" + f.extensions,
    "--profile=Test --force",
    "--do-not-include-pack-dependencies",
    "--install-extension",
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
