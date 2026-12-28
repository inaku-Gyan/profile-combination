import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { check, object } from "./config.js";
import { fingerprint } from "./graph.js";
import { checkDir, readOptional } from "./profiles.js";
import type { Installed } from "./extensions.js";

// Keys always use '/' on disk comparisons, including on Windows. Keep empty
// directories distinct from files and never follow links in either tree.
async function files(root: string, signal?: AbortSignal) {
  const result = new Map<string, string | null>();
  const dirs = [""];
  await checkDir(root);
  for (const dir of dirs) {
    signal?.throwIfAborted();
    const names = await readdir(join(root, dir));
    async function inspect(name: string) {
      signal?.throwIfAborted();
      const key = dir ? dir + "/" + name : name;
      const path = join(root, key);
      const stat = await lstat(path);
      if (stat.isDirectory()) {
        dirs.push(key);
        result.set(key, null);
        return;
      }
      check(stat.isFile() && stat.nlink === 1, "Unsafe file in the shared extension folder.");
      if (key === "package.json") {
        const m: unknown = JSON.parse((await readOptional(path)) ?? "");
        check(object(m), "Invalid local manifest.");
        delete m.__metadata;
        result.set(key, fingerprint(m));
        return;
      }
      const hash = createHash("sha256");
      if (stat.size < 256 * 1024) hash.update(await readFile(path, { signal }));
      else for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
      result.set(key, hash.digest("hex"));
    }
    // Large language tools contain thousands of small stubs. Bound open
    // handles and let outstanding reads settle before removing the probe.
    for (let i = 0; i < names.length; i += 8) {
      const reads = await Promise.allSettled(names.slice(i, i + 8).map(inspect));
      for (const read of reads) if (read.status === "rejected") throw read.reason;
    }
  }
  return result;
}

// Pylance extracts a separate CPython sandbox. Never trust arbitrary code
// under dist/wasi. Digests are from the archive and its sorted, extracted
// [path, sha256-or-null] entries, respectively.
// https://github.com/brettcannon/cpython-wasi-build/releases/tag/v3.14.7
const runtime = "dist/wasi/python-3.14.7";
const archiveHash = "2e064d3fb8172471d39d741348efa722349c40b96301f69968dff714999c584b";
const runtimeHash = "66a7eaa555cf6fe6bf7ec4e5c4108904117a40a03a68601ec15876d0a6ff3ac7";

function checkPylanceData(extras: Map<string, string | null>) {
  const tree = createHash("sha256");
  for (const key of [...extras.keys()].sort()) {
    const digest = extras.get(key);
    if (key.startsWith(runtime + "/")) {
      check(extras.get(runtime) === null, "Unexpected addition to a published runtime.");
      tree.update(JSON.stringify([key.slice(runtime.length + 1), digest]));
      continue;
    }
    if (key === runtime + ".zip") {
      check(digest === archiveHash, "Unrecognized Pylance runtime archive.");
      continue;
    }
    const allowed =
      digest === null
        ? key === "dist/wasi" ||
          key === runtime ||
          /^dist\/\.cache(?:\/local_indices(?:\/[a-f0-9]{64})?)?$/.test(key)
        : key === "dist/wasi/releases.json" ||
          /^dist\/\.cache\/local_indices\/[a-f0-9]{64}\/[\w.-]+\.json$/.test(key);
    check(allowed, "Unexpected file or directory in the local Pylance package.");
  }
  if (extras.has(runtime))
    check(tree.digest("hex") === runtimeHash, "Unrecognized Pylance runtime contents.");
}

// Verify every published entry before considering any additional local data.
export async function verifySharedPackage(
  existing: string,
  isolated: string,
  item: Installed,
  signal?: AbortSignal,
) {
  try {
    const local = await files(existing, signal);
    const expected = await files(isolated, signal);
    for (const [key, digest] of expected) {
      check(local.has(key), "A published file is missing.");
      check(local.get(key) === digest, "A published file differs from the Marketplace copy.");
      local.delete(key);
    }
    if (!local.size) return;
    check(
      item.id === "ms-python.vscode-pylance" &&
        item.origin === "gallery" &&
        item.verified &&
        item.uuid === "364d2426-116a-433a-a5d8-a5098dc3afbd",
      "Unexpected files in the shared extension folder.",
    );
    checkPylanceData(local);
  } catch (error) {
    signal?.throwIfAborted();
    const problem =
      error instanceof Error && !("code" in error) && !(error instanceof SyntaxError)
        ? error.message
        : "Unable to read the shared package.";
    throw new Error(
      problem +
        " Check its source and install the extension manually in the target profile, then refresh.",
    );
  }
}
