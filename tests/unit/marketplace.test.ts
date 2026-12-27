import { join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { desktopProbe } from "../../src/marketplace.js";
import { desktopRunner, inventory } from "../../src/extensions.js";
import { fixture, sources } from "./fixtures.js";
import { operate } from "../../src/operation.js";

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
    const report = await operate(env, { op: "apply", preview: true });
    expect(report.status, JSON.stringify(report)).toBe("ok");
    const planned = report.plans!.find((p) => p.profile === "W")!.extensions;
    expect(planned.length).toBeGreaterThan(1);
    expect((await inventory(f.extensions, f.profile("W")))!.size).toBe(0);
    expect((await inventory(f.extensions, f.extensions))!.size).toBe(0);
    const applied = await operate(env, { op: "apply", planId: report.planId! });
    expect(applied.status, JSON.stringify(applied)).toBe("ok");
    const actual = await inventory(f.extensions, f.profile("W"));
    expect(actual!.size).toBe(planned.length);
    for (const item of planned) expect(actual!.get(item.id)?.version).toBe(item.version);
    expect((await operate(env, { op: "apply" })).results).toEqual([]);
    await f.put("W", { ...(await f.get("W")), [key]: { install: [] } });
    const cleared = await operate(env, { op: "apply" });
    expect(cleared.status, JSON.stringify(cleared)).toBe("ok");
    expect((await inventory(f.extensions, f.profile("W")))!.size).toBe(0);
    expect((await inventory(f.extensions, f.profile("Other")))!.size).toBe(0);
    expect((await inventory(f.extensions, f.extensions))!.size).toBe(0);
  },
  400000,
);
