import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { check, extensionId, isExtension, object, reason } from "./config.js";
import { setting, type Units } from "./graph.js";
import { rememberManifest } from "./listings.js";
import { builtIn, checkDir, readOptional, writable, type Profile } from "./profiles.js";

export type Origin = "gallery" | "manual";
export interface Installed {
  id: string;
  origin: Origin;
  version: string;
  protected: boolean;
  applicationScoped?: boolean;
  pack: string[];
  requires: string[];
  verified: boolean;
  problem?: string;
  missingDirectory?: true;
  folder?: string;
  uuid?: string;
  platform?: string;
  pinned?: boolean;
  preRelease?: boolean;
}
export type Inventory = Map<string, Installed>;
export interface Operation {
  id: string;
  install?: Installed;
}
export type Runner = (profile: Profile, op: Operation) => Promise<void>;
const exec = promisify(execFile);

function list(values: unknown) {
  if (values === undefined) return [];
  check(Array.isArray(values) && values.every(isExtension), "Invalid extension references.");
  return values.map((id) => id.toLowerCase());
}
async function readInstalled(root: string, row: unknown): Promise<Installed> {
  check(
    object(row) &&
      object(row.identifier) &&
      isExtension(row.identifier.id) &&
      typeof row.version === "string" &&
      (row.metadata === undefined || object(row.metadata)),
    "Invalid extension record.",
  );
  const id = row.identifier.id.toLowerCase();
  const meta = row.metadata ?? {};
  const item: Installed = {
    id,
    version: row.version,
    origin: meta.source === "gallery" ? "gallery" : "manual",
    applicationScoped: meta.isApplicationScoped === true,
    protected:
      id === extensionId || !!(meta.isBuiltin || meta.isSystem || meta.isApplicationScoped),
    verified: false,
    pack: [],
    requires: [],
  };
  if (typeof meta.id === "string") item.uuid = meta.id;
  if (typeof meta.targetPlatform === "string") item.platform = meta.targetPlatform;
  if (meta.pinned) item.pinned = true;
  if (meta.isPreReleaseVersion) item.preRelease = true;
  try {
    check(
      !item.uuid || row.identifier.uuid === undefined || row.identifier.uuid === item.uuid,
      "Conflicting Marketplace identities.",
    );
    const folder = localFolder(root, row);
    item.folder = folder;
    const location = join(root, folder);
    await checkDir(root);
    try {
      await checkDir(location);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      item.missingDirectory = true;
      item.problem = "Extension directory missing.";
      return item;
    }
    const text = await readOptional(join(location, "package.json"));
    check(text, "Missing package.json.");
    const m: unknown = JSON.parse(text);
    check(
      object(m) &&
        typeof m.publisher === "string" &&
        typeof m.name === "string" &&
        (m.publisher + "." + m.name).toLowerCase() === id,
      "Manifest ID does not match " + id + ".",
    );
    check(
      m.version === item.version,
      "Expected version " + item.version + ", found " + String(m.version) + ".",
    );
    item.pack = list(m.extensionPack);
    item.requires = list(m.extensionDependencies);
    item.verified = true;
    rememberManifest(item, location, m);
  } catch (error) {
    item.problem =
      error instanceof SyntaxError
        ? "Invalid package.json."
        : object(error) && typeof error.code === "string"
          ? "Cannot read the local manifest (" + error.code + ")."
          : reason(error);
  }
  return item;
}

// Native profiles prefer relativeLocation. A stale absolute path must never
// override that location or lead to inspecting an unrelated package.
function localFolder(root: string, row: Record<string, unknown>) {
  let folder = row.relativeLocation;
  if (folder === undefined && object(row.location)) {
    const loc = row.location;
    const input = loc.fsPath ?? loc.path;
    check(
      loc.scheme === "file" && !loc.authority && typeof input === "string",
      "Expected a local extension path.",
    );
    const path =
      process.platform === "win32" && /^\/[A-Za-z]:/.test(input) ? input.slice(1) : input;
    check(
      isAbsolute(path) &&
        !path.split(/[\\/]/).includes("..") &&
        relative(root, dirname(path)) === "",
      "Extension path outside the local extensions directory.",
    );
    folder = basename(path);
  }
  check(
    typeof folder === "string" && /^[\w-][\w.+-]*$/.test(folder),
    "Unrecognized extension location.",
  );
  return folder;
}

export async function inventory(
  dir: string,
  file: string,
  builtin?: ReadonlySet<string>,
): Promise<Inventory | undefined> {
  const data = await readOptional(join(file, "extensions.json"));
  if (data === undefined) return undefined;
  const rows: unknown = JSON.parse(data);
  check(Array.isArray(rows), "Unrecognized extension list.");
  const result: Inventory = new Map();
  for (const item of await Promise.all(rows.map((r) => readInstalled(dir, r)))) {
    check(!result.has(item.id), "Ambiguous extension version: " + item.id);
    if (builtin?.has(item.id)) item.protected = true;
    result.set(item.id, item);
  }
  return result;
}

export function extensionValues(
  installed: Inventory,
  global: Inventory,
  notes: string[] = [],
): Units {
  const values: Units = new Map();
  for (const ext of installed.values()) {
    if (global.get(ext.id)?.applicationScoped) continue;
    if (ext.protected || global.get(ext.id)?.protected)
      notes.push(ext.id + " is protected or shared.");
    else if (ext.origin === "gallery") values.set(ext.id, true);
    else notes.push(ext.id + " is provided locally and unmanaged.");
  }
  return values;
}
export interface Operations {
  actions: Operation[];
  skipped: Map<string, string>;
  missing: string[];
  removals: string[];
  pendingRemovals?: string[];
}
// Apply to All Profiles can leave a gallery registration behind. A broken
// manifest in an existing directory may still hide a local dependency.
function superseded(local: Installed, shared: Installed) {
  return (
    local.missingDirectory &&
    !local.protected &&
    local.origin === "gallery" &&
    shared.applicationScoped &&
    shared.verified &&
    shared.origin === "gallery" &&
    local.id === shared.id &&
    local.version !== shared.version &&
    local.uuid &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(local.uuid) &&
    local.uuid === shared.uuid
  );
}

function unverified(item: Installed) {
  return item.version + " · " + (item.problem ?? "Manifest could not be verified.");
}

export function operations(
  installed: Inventory,
  global: Inventory,
  current: Units,
  desired: Units,
  installs: Installed[] = [],
): Operations {
  const actions: Operation[] = [],
    skipped = new Map<string, string>();
  const remove = new Set(
    [...current.keys()].filter(
      (k) => !setting(k) && !desired.has(k) && !global.get(k)?.applicationScoped,
    ),
  );
  const missing = [...desired.keys()].filter(
    (id) => !setting(id) && !installed.has(id) && !global.get(id)?.protected && id !== extensionId,
  );
  // A missing package can still reveal a dependency on an apparent extra.
  // Delay all removal decisions until the Marketplace checks have finished.
  if (missing.length !== installs.length)
    return { actions, skipped, missing, removals: [], pendingRemovals: [...remove] };
  const removals = [...remove];
  // Both manifests may survive a scope change, with different dependencies.
  const all = new Map(installed);
  for (const added of installs) all.set(added.id, added);
  for (const [id, shared] of global) {
    if (!shared.protected) continue;
    const local = installed.get(id);
    all.set(
      id,
      local && !superseded(local, shared)
        ? {
            ...shared,
            verified: local.verified && shared.verified,
            problem: [
              !local.verified && "Profile " + unverified(local),
              !shared.verified && "Default " + unverified(shared),
            ]
              .filter(Boolean)
              .join(" "),
            requires: [...local.requires, ...shared.requires],
            pack: [...local.pack, ...shared.pack],
          }
        : shared,
    );
  }
  const unknown = [...all.values()].find((e) => !e.verified);
  function closure(root: string) {
    const affected = new Set([root]);
    for (const key of affected)
      for (const member of all.get(key)?.pack ?? []) if (all.has(member)) affected.add(member);
    return affected;
  }
  // Recheck retained dependencies after each rejection, including nested packs.
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of remove) {
      const affected = closure(id);
      const protectedId = [...affected].find(
        (k) => !remove.has(k) || !all.has(k) || all.get(k)!.protected || k === extensionId,
      );
      const dependent = [...all.values()].find(
        (e) => !remove.has(e.id) && e.requires.some((k) => affected.has(k)),
      );
      const problem = unknown
        ? "Cannot verify dependencies of " +
          unknown.id +
          ". " +
          (unknown.problem ?? "") +
          " Check or reinstall this extension, then preview again."
        : protectedId
          ? "Removal may affect " + protectedId
          : dependent
            ? "Required by " + dependent.id
            : "";
      if (problem) {
        skipped.set(id, problem);
        remove.delete(id);
        changed = true;
      }
    }
  }
  // The CLI may take every nested member along with a pack. Schedule any
  // outside users of those members first, even if the pack itself has none.
  const pending = new Map([...remove].map((id) => [id, closure(id)]));
  while (pending.size) {
    let next: string | undefined;
    for (const [id, affected] of pending) {
      const blocked = [...pending.keys()].some(
        (other) => !affected.has(other) && all.get(other)!.requires.some((k) => affected.has(k)),
      );
      if (blocked) continue;
      next ??= id;
      if (![...pending].some(([parent, members]) => parent !== id && members.has(id))) {
        next = id;
        break;
      }
    }
    if (!next) {
      for (const id of pending.keys())
        skipped.set(id, "Cannot safely order circular removals. Review extension dependencies.");
      break;
    }
    actions.push({ id: next });
    pending.delete(next);
  }
  return { actions, skipped, missing, removals };
}

export function installArguments(id: string) {
  check(
    isExtension(id) && id !== extensionId && !id.endsWith(".vsix"),
    "Invalid Marketplace extension ID.",
  );
  return ["--install-extension", id, "--do-not-include-pack-dependencies"];
}

export function cliArguments(user: string, dir: string, p: Profile, op: Operation) {
  writable(p);
  check(
    p.id !== builtIn && p.name !== "Default" && !!p.name.trim() && !p.sharedExtensions,
    "Unsafe CLI profile.",
  );
  check(
    isExtension(op.id) && op.id !== extensionId && !op.id.endsWith(".vsix"),
    "Invalid extension operation.",
  );
  return [
    "--user-data-dir=" + dirname(user),
    "--extensions-dir=" + dir,
    "--profile=" + p.name,
    ...(op.install ? installArguments(op.id) : ["--uninstall-extension", op.id]),
  ];
}
export function cliEnvironment() {
  const env = { ...process.env };
  for (const name of Object.keys(env))
    if (name.startsWith("VSCODE_") || name === "NODE_OPTIONS") delete env[name];
  return { ...env, ELECTRON_RUN_AS_NODE: "1" };
}
// The bundled Node runtime normally gives an address 250 ms before
// switching families. Long-distance CDN connections can need more time.
export const galleryConnectMs = 1200;
export const galleryNetworkArgs = [
  "--network-family-autoselection-attempt-timeout=" + galleryConnectMs,
];

export function desktopRunner(
  user: string,
  dir: string,
  appRoot: string,
  executable: string,
): Runner | undefined {
  const cli = resolve(appRoot, "out", "cli.js");
  if (!existsSync(cli) || !existsSync(executable)) return undefined;
  return async (profile, op) => {
    try {
      await exec(
        executable,
        [...(op.install ? galleryNetworkArgs : []), cli, ...cliArguments(user, dir, profile, op)],
        {
          env: cliEnvironment(),
          timeout: 120000,
          windowsHide: true,
        },
      );
    } catch (e) {
      throw new Error(
        "VS Code CLI failed for " +
          op.id +
          ". " +
          reason(e).split("\n").slice(1, 4).join(" ").slice(0, 400),
      );
    }
  };
}
