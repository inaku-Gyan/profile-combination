import { link, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { listings } from "../../src/listings.js";
import { Session } from "../../src/session.js";
import { snapshot, stamp } from "../../src/snapshot.js";
import { fixture, root, source } from "./fixtures.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XzLbWQAAAABJRU5ErkJggg==",
  "base64",
);
async function setManifest(dir: string, extra: Record<string, unknown>) {
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({ publisher: "pub", name: "tool", version: "1", ...extra }),
  );
}

test("verified local metadata covers missing and shared entries without entering sync data", async () => {
  const f = await fixture({
    Base: root,
    Work: { "profileCombination.sources": [source("Base", false, true)] },
  });
  await f.installed("Base", ["pub.tool"]);
  await f.installed("Default", ["pub.shared"], true);
  const before = await snapshot(f.env);
  const path = join(f.extensions, "pub.tool-1");
  await setManifest(path, { displayName: "%toolName%", icon: "./assets/icon.png" });
  await writeFile(join(path, "package.nls.json"), JSON.stringify({ toolName: "My Tool" }));
  await mkdir(join(path, "assets"));
  await writeFile(join(path, "assets", "icon.png"), png);
  await setManifest(join(f.extensions, "pub.shared-1"), { name: "shared", displayName: "Global" });
  const after = await snapshot(f.env);
  expect(stamp(after.items.get("Base")!)).toBe(stamp(before.items.get("Base")!));
  const session = await Session.start(f.env, "import");
  const msg = await session.panelMessage();
  expect(msg.view.profiles.find((p) => p.name === "Work")?.missing).toEqual(["pub.tool"]);
  expect(msg.view.globalExtensions).toEqual(["pub.shared"]);
  expect(msg.listings).toEqual({
    "pub.tool": { name: "My Tool", icon: "data:image/png;base64," + png.toString("base64") },
    "pub.shared": { name: "Global" },
  });
  expect(JSON.stringify(msg)).not.toContain(f.extensions);
  expect((await session.panelMessage()).listings).toBeUndefined();
});

test("missing and invalid metadata never expose external resources or file links", async () => {
  const f = await fixture({ Base: root });
  await f.installed("Base", ["pub.tool"]);
  const path = join(f.extensions, "pub.tool-1");
  await writeFile(join(f.extensions, "outside.png"), png);
  await symlink(join(f.extensions, "outside.png"), join(path, "link.png"));
  await symlink(f.extensions, join(path, "dir"), "dir");
  await writeFile(join(path, "data.png"), png);
  await link(join(path, "data.png"), join(path, "hard.png"));
  await writeFile(join(path, "bad.png"), "<svg/>");
  await writeFile(join(path, "large.png"), Buffer.concat([png, Buffer.alloc(256 * 1024)]));
  for (const icon of [
    "https://example.org/i.png",
    "../outside.png",
    "dir/outside.png",
    "link.png",
    "hard.png",
    "bad.png",
    "large.png",
    "x.svg",
    "absent.png",
  ]) {
    await setManifest(path, { displayName: "%missing%", icon });
    expect(await listings(await snapshot(f.env))).toEqual({});
  }
  await setManifest(path, { version: "2", displayName: "Invalid" });
  expect(await listings(await snapshot(f.env))).toEqual({});
});

test("a new root owns its extensions even before its former target baseline is cleared", async () => {
  const f = await fixture({
    Base: root,
    Work: { "profileCombination.sources": [source("Base", false, true)] },
  });
  await f.installed("Base", ["pub.tool"]);
  await f.installed("Work", ["pub.tool"]);
  const session = await Session.start(f.env);
  const ui = { confirm: async () => true, open: async () => {} };
  await session.handle({ action: "apply" }, ui);
  const work = () => session.view().profiles.find((p) => p.name === "Work");
  expect(work()?.inherited).toEqual(["pub.tool"]);
  await session.handle({ action: "save", id: "Work", config: { root: true } }, ui);
  expect(work()).toMatchObject({
    role: "root",
    owned: ["pub.tool"],
    inherited: [],
    clearing: true,
  });
});
