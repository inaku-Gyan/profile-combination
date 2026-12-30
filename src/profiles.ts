import { lstat, readFile } from "node:fs/promises";
import { basename, dirname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  check,
  config,
  configured,
  managedControl,
  controlNames,
  fromSettings,
  object,
  parseSettings,
  prefix,
  reason,
  refKey,
  globalConfig,
  globalKeys,
  type ItemList,
  sharedKey,
  type Config,
  type Document,
  type Reference,
  type Rules,
} from "./config.js";

export const builtIn = "__default__profile__";
export const fixedSharedSettings = [sharedKey, "mcp"] as const;
export interface Profile {
  id: string;
  name: string;
  dir: string;
  sharedSettings: boolean;
  sharedExtensions: boolean;
  text: string | undefined;
  data: Document;
  config: Config;
  problems: string[];
  identityConflict?: boolean;
  unsaved?: boolean;
  uncertainScope?: boolean;
}
export interface Catalog {
  profiles: Map<string, Profile>;
  // Only the manager retains candidates for explicit enrollment. They never
  // participate in source lookup, extension inventory or sync.
  unmanaged?: Map<string, Profile>;
  rules: Rules;
  globalIgnore: ItemList;
  shared: Set<string>;
  // Keep the saved file for the read-only reference when discovery uses a draft.
  savedDefault?: { text: string | undefined };
}

// Enrollment compares the complete Profile record. Icon changes are display-only.
const icons = new WeakMap<Profile, string>();

export function profileIconId(p: Profile) {
  return icons.get(p);
}

export async function readOptional(path: string): Promise<string | undefined> {
  try {
    const stat = await lstat(path);
    check(
      stat.isFile() && stat.nlink === 1,
      "Expected a regular, unlinked file: " + basename(path),
    );
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

export async function checkDir(path: string): Promise<void> {
  const stat = await lstat(path);
  check(stat.isDirectory(), "Unsafe or missing directory: " + basename(path));
}

function profileFolder(root: string, value: unknown): string {
  let folder: string;
  if (typeof value === "string") {
    // VS Code moved its internal Agents profile under builtin/. Keep its ID
    // for collision checks without allowing nested paths for user profiles.
    if (value === "builtin/agents" || value === "builtin\\agents")
      return join(root, "builtin", "agents");
    check(/^[a-z0-9_-]+$/i.test(value), "Unrecognized profile location.");
    folder = join(root, value);
  } else {
    check(
      object(value) &&
        (value.scheme === "file" || value.scheme === "vscode-userdata") &&
        typeof value.path === "string" &&
        !value.authority,
      "Expected a local profile.",
    );
    const url = new URL("file:///");
    url.pathname = value.path;
    folder = normalize(fileURLToPath(url));
  }
  check(
    dirname(folder) === root && /^[a-z0-9_-]+$/i.test(basename(folder)),
    "Unrecognized profile directory.",
  );
  return folder;
}

async function registry(user: string) {
  await checkDir(join(user, "globalStorage"));
  const text = await readOptional(join(user, "globalStorage", "storage.json"));
  check(text, "Cannot locate the desktop VS Code profile registry.");
  const storage: unknown = JSON.parse(text);
  check(object(storage), "Unknown profile registry format.");
  const entries = storage.userDataProfiles === undefined ? [] : storage.userDataProfiles;
  check(Array.isArray(entries), "Unknown profile registry format.");
  if (entries.length) await checkDir(join(user, "profiles"));
  return entries as unknown[];
}

// Title actions only need the registry, even for profiles with invalid settings.
export async function registeredProfiles(user: string, report?: (message: string) => void) {
  user = resolve(user);
  await checkDir(user);
  const profiles = new Map<string, Profile>();
  const names = new Map<string, number>([["Default", 1]]);
  const ids = new Set([builtIn]);
  profiles.set(builtIn, profile(builtIn, "Default", user, false, false));
  let entries: unknown[];
  try {
    entries = await registry(user);
  } catch (error) {
    if (!report) throw error;
    report("Cannot read the local profile registry. Only Default could be checked.");
    return profiles;
  }
  for (const [index, entry] of entries.entries()) {
    try {
      check(
        object(entry) &&
          typeof entry.name === "string" &&
          entry.name.trim() &&
          !/[\0\r\n]/.test(entry.name),
        "Invalid registered profile.",
      );
      const name = entry.name;
      names.set(name, (names.get(name) ?? 0) + 1);
      const dir = profileFolder(join(user, "profiles"), entry.location);
      const id = basename(dir);
      check(!ids.has(id.toLowerCase()), "Duplicate native profile ID.");
      ids.add(id.toLowerCase());
      if (id === "agents" || entry.isInternal || entry.isTransient) continue;
      const flags = entry.useDefaultFlags === undefined ? {} : entry.useDefaultFlags;
      check(
        object(flags) && Object.values(flags).every((x) => typeof x === "boolean"),
        "Unknown sharing flags.",
      );
      const p = profile(id, name, dir, flags.settings === true, flags.extensions === true);
      if (typeof entry.icon === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(entry.icon))
        icons.set(p, entry.icon);
      profiles.set(id, p);
    } catch (error) {
      if (!report) throw error;
      report("Cannot verify registry entry " + (index + 1) + ". " + reason(error));
    }
  }
  for (const p of profiles.values()) {
    if (p.id !== builtIn && names.get(p.name)! > 1) {
      p.identityConflict = true;
      p.problems.push("Duplicate or reserved name. Rename this profile in VS Code.");
    }
  }
  return profiles;
}

export function sharedSettings(data: Document, application: Iterable<string> = []) {
  const shared = new Set([...application, ...fixedSharedSettings]);
  const common = data[sharedKey];
  if (common !== undefined) {
    check(
      Array.isArray(common) && common.every((x) => typeof x === "string"),
      "Invalid shared settings list.",
    );
    for (const key of common) shared.add(key as string);
  }
  check(
    ![...shared].some((key) => managedControl(key) && !globalKeys.includes(key)),
    "Profile Combination controls cannot be applied to all profiles.",
  );
  return shared;
}

// Normalized configuration contains empty defaults. Only a field present in
// the user file (including an empty declaration) can opt a resource in.
export function scope(p: Profile) {
  if (p.sharedSettings || p.sharedExtensions) return { settings: false, extensions: false };
  function manages(name: "settings" | "extensions", field: string) {
    const options = p.data[prefix + name];
    return (
      p.config.sources.some((source) => source[name]) ||
      (object(options) && (Object.hasOwn(options, field) || Object.hasOwn(options, "remove")))
    );
  }
  return {
    settings: manages("settings", "override"),
    extensions: manages("extensions", "install"),
  };
}

export function role(p: Profile) {
  if (p.id === builtIn) return "shared";
  if (p.sharedSettings || p.sharedExtensions) return "inactive";
  const { root } = p.config;
  const resources = scope(p);
  if (root) return "root";
  if (Object.hasOwn(p.data, prefix + "sources") || resources.settings || resources.extensions)
    return "target";
  return "inactive";
}

export function selectProfiles(
  profiles: Map<string, Profile>,
  buffer?: (file: string) => string | undefined,
  bindings: Record<string, string> = {},
) {
  const drafts = new Set<Profile>();
  for (const [id, p] of profiles) {
    if (p.sharedSettings || p.sharedExtensions) {
      profiles.delete(id);
      continue;
    }
    const draft = buffer?.(join(p.dir, "settings.json"));
    const missing =
      p.text === undefined &&
      Object.keys(bindings).some((key) => key.startsWith("[" + JSON.stringify(id) + ","));
    if (
      id !== builtIn &&
      !p.uncertainScope &&
      !missing &&
      !configured(p.text) &&
      !configured(draft)
    ) {
      profiles.delete(id);
      continue;
    }
    if (draft !== undefined) {
      drafts.add(p);
      p.text = draft;
    }
  }
  return drafts;
}

export async function discover(
  user: string,
  application: Iterable<string> = [],
  bindings: Record<string, string> = {},
  buffer?: (file: string) => string | undefined,
  purpose: "sync" | "manage" | "inspect" = "sync",
): Promise<Catalog> {
  const profiles = await readProfiles(user);
  const unmanaged = purpose === "sync" ? undefined : new Map(profiles);
  const base = profiles.get(builtIn)!;
  const savedText = base.text;
  const drafts = selectProfiles(profiles, buffer, bindings);
  const aliases = new Map<string, number>();
  for (const p of profiles.values()) {
    try {
      if (drafts.has(p)) {
        p.unsaved = true;
        if (purpose !== "inspect")
          p.problems.push("Unsaved settings. Save or discard changes first.");
      }
      if (p.text !== undefined) p.data = parseSettings(p.text);
      for (const name of Object.keys(p.data))
        if (managedControl(name) && !controlNames.has(name))
          p.problems.push("Unknown Profile Combination setting " + name + ". Check the spelling.");
      p.config = fromSettings(
        p.data,
        ([field], msg) => {
          if (field === "sources") p.uncertainScope = true;
          p.problems.push(msg);
        },
        p === base,
      );
    } catch (e) {
      p.uncertainScope = true;
      p.problems.push(reason(e));
    }
    const key = p.config.id;
    if (key) aliases.set(key, (aliases.get(key) ?? 0) + 1);
  }
  if (unmanaged) for (const id of profiles.keys()) unmanaged.delete(id);
  else check(!base.problems.length, "Cannot read Default settings. " + base.problems.join(" "));
  for (const p of profiles.values())
    if ((aliases.get(p.config.id) ?? 0) > 1) {
      p.identityConflict = true;
      p.problems.push("Duplicate custom ID: " + p.config.id);
    }
  const scope = unmanaged ? { profiles, unmanaged } : { profiles };
  const saved = drafts.has(base) ? { savedDefault: { text: savedText } } : {};
  try {
    return {
      ...scope,
      ...saved,
      shared: sharedSettings(base.data, application),
      ...globalConfig(base.data),
    };
  } catch (error) {
    if (!unmanaged) throw error;
    // Keep the JSON repair entry accessible. The error blocks the entire batch.
    base.problems.push(reason(error));
    return { ...scope, ...saved, shared: sharedSettings({}, application), ...globalConfig({}) };
  }
}

function profile(
  id: string,
  name: string,
  dir: string,
  sharedSettings: boolean,
  sharedExtensions: boolean,
): Profile {
  return {
    id,
    name,
    dir,
    sharedSettings,
    sharedExtensions,
    text: undefined,
    data: {},
    config: config({}),
    problems: [],
  };
}

// Validation can inspect the remaining profiles after an error, while sync
// requires an intact registry.
export async function readProfiles(user: string, report?: (message: string) => void) {
  const profiles = await registeredProfiles(user, report);
  for (const p of profiles.values()) {
    if (p.sharedSettings || p.sharedExtensions) continue;
    try {
      await checkDir(p.dir);
      p.text = await readOptional(join(p.dir, "settings.json"));
    } catch (e) {
      p.uncertainScope = true;
      p.problems.push(reason(e));
    }
  }
  return profiles;
}

export function writable(p: Profile) {
  check(
    p.id !== builtIn && !p.sharedSettings && !p.sharedExtensions && !p.problems.length,
    p.name + " is unavailable. " + p.problems.join(" "),
  );
}

export function candidates(catalog: Catalog, ref: Reference) {
  return [...catalog.profiles.values()].filter((p) =>
    "builtin" in ref
      ? p.id === builtIn
      : p.id !== builtIn && ("profile" in ref ? p.name === ref.profile : p.config.id === ref.id),
  );
}

export function lookup(catalog: Catalog, ref: Reference): Profile {
  const matches = candidates(catalog, ref);
  check(
    matches.length === 1,
    "Missing or ambiguous source: " + refKey(ref) + ". Declare a root or a target first.",
  );
  const p = matches[0]!;
  check(!p.problems.length, p.name + ": " + p.problems.join(" "));
  return p;
}
