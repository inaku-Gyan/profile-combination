import { join } from "node:path";
import { link, mkdir, symlink, unlink, writeFile } from "node:fs/promises";
import { expect, test } from "vite-plus/test";
import { verifySharedPackage } from "../../src/packageCheck.js";
import type { Installed } from "../../src/extensions.js";
import { fixture } from "./fixtures.js";

const item: Installed = {
  id: "ms-python.vscode-pylance",
  uuid: "364d2426-116a-433a-a5d8-a5098dc3afbd",
  version: "2026.4.1",
  verified: true,
  origin: "gallery",
  pack: [],
  requires: [],
  protected: false,
};
const cache = "dist/.cache/local_indices/" + "1".repeat(64);
async function packages() {
  const f = await fixture({});
  const shared = join(f.dir, "existing");
  const gallery = join(f.dir, "new");
  for (const root of [shared, gallery]) {
    await mkdir(join(root, "dist"), { recursive: true });
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ version: item.version, __metadata: { installedTimestamp: root } }),
    );
    await writeFile(join(root, "dist/main.js"), "published");
  }
  await mkdir(join(shared, cache), { recursive: true });
  await writeFile(join(shared, cache, "types.json"), "{}");
  await mkdir(join(shared, "dist/wasi"));
  await writeFile(join(shared, "dist/wasi/releases.json"), "{}");
  const verify = (change: Partial<Installed> = {}, signal?: AbortSignal) =>
    verifySharedPackage(shared, gallery, { ...item, ...change }, signal);
  return { shared, gallery, verify };
}

test("only verified Marketplace Pylance can add bounded runtime data", async () => {
  const { verify } = await packages();
  await verify();
  for (const change of [
    { id: "other.tool" },
    { uuid: "other" },
    { verified: false },
    { origin: "manual" },
  ] as const)
    await expect(verify(change)).rejects.toThrow(/Unexpected files.*manually/);
  await expect(verify({}, AbortSignal.abort())).rejects.toThrow(/abort/i);
});

test("all published files, including any published under a cache path, still have to match", async () => {
  const { shared, gallery, verify } = await packages();
  await mkdir(join(gallery, cache), { recursive: true });
  const index = join(gallery, cache, "types.json");
  await writeFile(index, "{}");
  await verify();
  await writeFile(index, "changed");
  await expect(verify()).rejects.toThrow("differs");
  await writeFile(index, "{}");
  await unlink(join(shared, "dist/main.js"));
  await expect(verify()).rejects.toThrow("missing");
});

test("reject unknown additions, links and unverified runtime code even for Pylance", async () => {
  const { shared, verify } = await packages();
  for (const key of [
    "other.js",
    "dist/.cache/anything.js",
    cache + "/file.js",
    "dist/wasi/python-3.14.7.zip",
    "dist/wasi/other.wasm",
  ]) {
    const file = join(shared, key);
    await writeFile(file, "untrusted");
    await expect(verify()).rejects.toThrow(/Unexpected|Unrecognized/);
    await unlink(file);
  }
  const extra = join(shared, cache, "other.json");
  await link(join(shared, cache, "types.json"), extra);
  await expect(verify()).rejects.toThrow("Unsafe");
  await unlink(extra);
  await symlink(join(shared, "dist"), extra, "junction");
  await expect(verify()).rejects.toThrow("Unsafe");
  await unlink(extra);
  const wasi = join(shared, "dist/wasi/python-3.14.7");
  await mkdir(wasi);
  await writeFile(join(wasi, "python.wasm"), "modified runtime");
  await expect(verify()).rejects.toThrow("runtime contents");
});
