import { join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { desktopProbe } from "../../src/marketplace.js";
import { desktopRunner, inventory } from "../../src/extensions.js";
import { fixture, sources } from "./fixtures.js";
import { apply } from "../../src/apply.js";
import { prepare, describe } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";

// Explicit opt-in. Never download gallery content in the default test suite.
test.runIf(process.env.PROFILE_COMBINATION_LIVE_TEST === "1")(
  "desktop Marketplace probe is isolated and matches profile installation",
  async () => {
    const f = await fixture({ W: sources(), Other: sources() });
    const path = resolve(".vscode-test/vscode-linux-x64-1.100.0");
    const app = join(path, "resources/app"),
      exe = join(path, "code");
    const id = "ms-vscode-remote.remote-ssh";
    const key = "profileCombination.extensions";
    await f.put("W", { [key]: { install: [id] } });
    const env = {
      ...f.env,
      run: desktopRunner(f.user, f.extensions, app, exe),
      probe: () => desktopProbe(f.extensions, app, exe),
    };
    const snap = await snapshot(env);
    const target = { id: "W", resource: "extensions" } as const;
    const plan = await prepare(snap, undefined, target);
    const planned = describe(plan.plans[0]!, snap.globalExtensions).extensions;
    expect(planned.length).toBeGreaterThan(1);
    expect((await inventory(f.extensions, f.profile("W")))!.size).toBe(0);
    expect((await inventory(f.extensions, f.extensions))!.size).toBe(0);
    const applied = await apply(snap, plan, true);
    expect(applied.every((r) => r.ok)).toBe(true);
    const actual = await inventory(f.extensions, f.profile("W"));
    expect(actual!.size).toBe(planned.length);
    for (const item of planned) expect(actual!.get(item.id)?.version).toBe(item.version);
    const again = await snapshot(env);
    expect(await apply(again, await prepare(again, undefined, target))).toEqual([]);
    await f.put("W", { ...(await f.get("W")), [key]: { install: [] } });
    const clearing = await snapshot(env);
    const cleared = await apply(clearing, await prepare(clearing, undefined, target));
    expect(cleared.every((r) => r.ok)).toBe(true);
    expect((await inventory(f.extensions, f.profile("W")))!.size).toBe(0);
    expect((await inventory(f.extensions, f.profile("Other")))!.size).toBe(0);
    expect((await inventory(f.extensions, f.extensions))!.size).toBe(0);
  },
  400000,
);
