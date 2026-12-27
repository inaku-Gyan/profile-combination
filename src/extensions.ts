import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { check, extensionId, isExtension, object, reason } from "./config.js";
import { setting, type Units } from "./graph.js";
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
}
export type Inventory = Map<string, Installed>;
export interface Operation {
  id: string;
  install: boolean;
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
  const folder = row.relativeLocation;
  if (
    typeof folder !== "string" ||
    !/^[\w.-]+$/.test(folder) ||
    !folder.toLowerCase().startsWith(id + "-")
  )
    return item;
  try {
    const location = join(root, folder);
    await checkDir(location);
    const text = await readOptional(join(location, "package.json"));
    if (!text) return item;
    const m: unknown = JSON.parse(text);
    if (
      !object(m) ||
      typeof m.publisher !== "string" ||
      typeof m.name !== "string" ||
      (m.publisher + "." + m.name).toLowerCase() !== id ||
      m.version !== item.version
    )
      return item;
    item.pack = list(m.extensionPack);
    item.requires = list(m.extensionDependencies);
    item.verified = true;
  } catch {
    /* Unknown manifests block removals, but still count as installed. */
  }
  return item;
}

export async function inventory(dir: string, file: string): Promise<Inventory | undefined> {
  const data = await readOptional(join(file, "extensions.json"));
  if (data === undefined) return undefined;
  const rows: unknown = JSON.parse(data);
  check(Array.isArray(rows), "Unrecognized extension list.");
  const result: Inventory = new Map();
  for (const item of await Promise.all(rows.map((r) => readInstalled(dir, r)))) {
    check(!result.has(item.id), "Ambiguous extension version: " + item.id);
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
    else values.set(ext.id, ext.origin);
  }
  return values;
}
export interface Operations {
  actions: Operation[];
  skipped: Map<string, string>;
}
export function operations(
  installed: Inventory,
  global: Inventory,
  current: Units,
  desired: Units,
): Operations {
  const actions: Operation[] = [],
    skipped = new Map<string, string>();
  const remove = new Set(
    [...current.keys()].filter(
      (k) => !setting(k) && !desired.has(k) && !global.get(k)?.applicationScoped,
    ),
  );
  for (const [id, origin] of desired)
    if (!setting(id) && !current.has(id) && !global.get(id)?.applicationScoped) {
      if (origin !== "gallery" || !isExtension(id) || id.endsWith(".vsix"))
        skipped.set(id, "Install manually. Marketplace origin is unconfirmed.");
      else if (id === extensionId || global.get(id)?.protected || installed.has(id))
        skipped.set(id, "Protected or already installed.");
      else actions.push({ id, install: true });
    }
  // Both manifests may survive a scope change, with different dependencies.
  const all = new Map(installed);
  for (const [id, shared] of global) {
    if (!shared.protected) continue;
    const local = installed.get(id);
    all.set(
      id,
      local
        ? {
            ...shared,
            verified: local.verified && shared.verified,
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
        ? "Cannot verify dependencies of " + unknown.id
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
  // Ask VS Code to remove packs before their members and dependents before dependencies.
  const order: string[] = [];
  const seen = new Set<string>();
  function visit(id: string) {
    if (seen.has(id)) return;
    seen.add(id);
    for (const other of remove)
      if (all.get(other)?.requires.includes(id) || all.get(other)?.pack.includes(id)) visit(other);
    order.push(id);
  }
  for (const id of remove) visit(id);
  for (const id of order) actions.push({ id, install: false });
  return { actions, skipped };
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
    ...(op.install
      ? ["--do-not-include-pack-dependencies", "--install-extension"]
      : ["--uninstall-extension"]),
    op.id,
  ];
}
export function cliEnvironment() {
  const env = { ...process.env };
  for (const name of Object.keys(env))
    if (name.startsWith("VSCODE_") || name === "NODE_OPTIONS") delete env[name];
  return { ...env, ELECTRON_RUN_AS_NODE: "1" };
}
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
      await exec(executable, [cli, ...cliArguments(user, dir, profile, op)], {
        env: cliEnvironment(),
        timeout: 120000,
        windowsHide: true,
      });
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
