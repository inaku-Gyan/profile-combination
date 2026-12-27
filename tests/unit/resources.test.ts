import { test, expect } from "vite-plus/test";
import { saveConfig } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { decode } from "../../src/state.js";
import { fixture, execute, sources, source, root } from "./fixtures.js";

const ext = "profileCombination.extensions";
const cfg = "profileCombination.settings";
const ids = ["antfu.vite", "dbaeumer.vscode-eslint", "esbenp.prettier-vscode"];

test("only the presence of positive or negative declarations enables a whole category", async () => {
  const f = await fixture({
    None: { ...sources(), size: 16 },
    Ignore: { ...sources(), size: 16, [ext]: { ignore: ["x.y"] }, [cfg]: { ignore: ["tab"] } },
    Empty: { size: 16, [ext]: { install: [] }, [cfg]: { override: {} } },
    Remove: { size: 16, [ext]: { remove: ["antfu.vite"] }, [cfg]: { remove: ["other"] } },
  });
  for (const { name } of f.entries) await f.installed(name, ids);
  const run = async ({ id }: { id: string }, op: { id: string }) => {
    const remaining = [...(await snapshot(f.env)).items.get(id)!.installed.keys()].filter(
      (x) => x !== op.id,
    );
    await f.installed(id, remaining);
  };
  const env = { ...f.env, run };
  const batch = preview(await snapshot(env));
  expect(batch.plans.map((p) => p.ops.actions.map((a) => a.id))).toEqual([[], [], ids, ids]);
  await execute(env);
  for (const name of ["None", "Ignore"]) {
    expect((await f.get(name)).size).toBe(16);
    expect((await snapshot(env)).items.get(name)!.installed.size).toBe(3);
  }
  for (const name of ["Empty", "Remove"]) {
    expect((await f.get(name)).size).toBeUndefined();
    expect((await snapshot(env)).items.get(name)!.installed.size).toBe(0);
  }
});
test("import and apply have the same boundaries and stop tracking a released resource", async () => {
  const f = await fixture({
    R: { ...root, size: 16 },
    W: { ...sources("R"), size: 20 },
    E: { "profileCombination.sources": [source("R", false, true)], size: 22 },
    Child: { ...sources("E") },
  });
  await f.installed("W", ids);
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[ext]).toBeUndefined();
  expect((await f.get("E"))[cfg]).toBeUndefined();
  await execute(f.env);
  expect((await f.get("E")).size).toBe(22);
  expect((await f.get("Child")).size).toBeUndefined();
  expect(decode(await f.get("E"))?.actual).toEqual({});
  const w = await f.get("W");
  delete w[cfg];
  await f.put("W", { ...w, ...sources() });
  await execute(f.env);
  expect((await f.get("W")).size).toBe(20);
  expect(decode(await f.get("W"))?.actual).toEqual({});
  await f.put("W", { ...(await f.get("W")), ...sources("R") });
  await execute(f.env, { mode: "import" });
  expect((await f.get("W"))[cfg]).toEqual({ override: { size: 20 } });
});
test("saving a normalized definition cannot accidentally opt in to unmanaged resources", async () => {
  const f = await fixture({ W: { ...sources(), size: 16 } });
  const snap = await snapshot(f.env);
  await saveConfig(snap, "W", { ...snap.items.get("W")!.p.config, id: "mine" });
  const data = await f.get("W");
  expect(data).toEqual({ ...sources(), size: 16, "profileCombination.id": "mine" });
});
