import { lstat, open, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Uri } from "vscode";
import { extensionId, object, parseSettings } from "./config.js";
import type { Command, Outcome } from "./operation.js";
import { checkDir } from "./profiles.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type Link = Pick<Uri, "scheme" | "authority" | "path" | "query" | "fragment">;
export function requestId(uri: Link, scheme: string) {
  if (
    uri.scheme !== scheme ||
    uri.authority.toLowerCase() !== extensionId ||
    uri.query ||
    uri.fragment ||
    !uri.path.startsWith("/request/")
  )
    return;
  const id = uri.path.slice("/request/".length);
  return uuid.test(id) ? id : undefined;
}
export function parseRequest(text: string): Command | undefined {
  try {
    const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (!object(data)) return;
    parseSettings(text); // reject duplicate fields, including escaped spellings
    if (data.op === "validate" && Object.keys(data).length === 1) return { op: "validate" };
    if (
      data.op === "import" &&
      Object.keys(data).every((k) => k === "op" || k === "force") &&
      (data.force === undefined || typeof data.force === "boolean")
    )
      return { op: data.op, force: data.force ?? false };
    if (
      data.op === "apply" &&
      Object.keys(data).every((k) => ["op", "preview", "planId"].includes(k))
    ) {
      if (data.planId !== undefined) {
        if (
          data.preview !== undefined ||
          typeof data.planId !== "string" ||
          !/^[\w-]{43}$/.test(data.planId)
        )
          return;
        return { op: "apply", planId: data.planId };
      }
      if (data.preview === undefined) return { op: "apply" };
      if (typeof data.preview === "boolean") return { op: "apply", preview: data.preview };
    }
  } catch {
    // Invalid JSON must not leak user-supplied contents in the response.
  }
  return;
}
const minute = 60_000;
const accepted = "accepted";
const request = "request.json",
  response = "response.json";
export const requestRoot = (storage: string) => join(storage, "cli", "v1");

async function exists(file: string) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function cleanup(root: string) {
  for (const name of await readdir(root)) {
    if (!uuid.test(name)) continue;
    try {
      const dir = join(root, name);
      await checkDir(dir);
      const done = await lstat(join(dir, response));
      if (!done.isFile() || Date.now() - done.mtimeMs < 24 * 60 * minute) continue;
      // Only expire our own completed requests. Never traverse caller content.
      const names = await readdir(dir);
      if (names.length !== 3 || ![request, response, accepted].every((x) => names.includes(x)))
        continue;
      await unlink(join(dir, request));
      await unlink(join(dir, response));
      await unlink(join(dir, accepted));
      await rmdir(dir);
    } catch {
      /* Another client may have already collected the result. */
    }
  }
}

async function readCommand(file: string): Promise<Command | undefined> {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096) return;
  if (process.getuid && stat.uid !== process.getuid()) return;
  const age = Date.now() - stat.mtimeMs;
  if (age > 5 * minute || age < -minute) return;
  const handle = await open(file, "r");
  try {
    const opened = await handle.stat();
    if (
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.size !== stat.size ||
      opened.mtimeMs !== stat.mtimeMs
    )
      return;
    return parseRequest(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}

// A link alone never supplies an operation. Claim a prepared directory once,
// including across simultaneous notifications in different extension hosts.
export async function handleRequest(
  storage: string,
  id: string,
  run: (command: Command) => Promise<Outcome>,
) {
  if (!uuid.test(id)) return;
  const root = requestRoot(storage),
    dir = join(root, id);
  try {
    for (const path of [storage, join(storage, "cli"), root, dir]) await checkDir(path);
    if (!(await exists(join(dir, request))) || (await exists(join(dir, response)))) return;
    const claim = await open(join(dir, accepted), "wx", 0o600);
    await claim.close();
  } catch {
    return;
  }
  const command = await readCommand(join(dir, request)).catch(() => undefined);
  let outcome: Outcome;
  if (!command)
    outcome = {
      status: "invalid",
      message:
        "Invalid or expired request. Use a new UUID and a valid JSON request within five minutes.",
    };
  else {
    try {
      outcome = await run(command);
    } catch {
      outcome = {
        status: "failed",
        message:
          "The local desktop operation could not finish. Validate before making another change.",
      };
    }
  }
  const pending = join(dir, "response.tmp");
  const output = await open(pending, "wx", 0o600);
  try {
    await output.writeFile(JSON.stringify({ id, ...outcome }) + "\n");
  } finally {
    await output.close();
  }
  await rename(pending, join(dir, response));
  await cleanup(root).catch(() => {});
}
