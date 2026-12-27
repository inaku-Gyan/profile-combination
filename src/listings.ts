import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { object } from "./config.js";
import type { Installed } from "./extensions.js";
import { checkDir } from "./profiles.js";
import type { Snapshot } from "./snapshot.js";

export type Listing = { name?: string; icon?: string };
export type Listings = Record<string, Listing>;
type Manifest = { dir: string; name: unknown; icon: unknown };

// Keep presentation data out of fingerprints and raw paths out of the webview.
const manifests = new WeakMap<Installed, Manifest>();

export function rememberManifest(item: Installed, dir: string, manifest: Record<string, unknown>) {
  manifests.set(item, { dir, name: manifest.displayName, icon: manifest.icon });
}

async function asset(dir: string, relative: string) {
  const parts = relative.replace(/^\.\//, "").split("/");
  if (parts.length > 8 || parts.some((s) => !s || s === "." || s === ".." || /[\\:\0]/.test(s)))
    return;
  await checkDir(dir);
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    await checkDir(dir);
  }
  const path = join(dir, parts.at(-1)!);
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > 256 * 1024) return;
  return readFile(path);
}

async function displayName(m: Manifest) {
  let name = m.name;
  if (typeof name === "string" && /^%[^%]+%$/.test(name)) {
    const bytes = await asset(m.dir, "package.nls.json");
    if (!bytes) return;
    const strings: unknown = JSON.parse(bytes.toString("utf8"));
    if (!object(strings)) return;
    name = strings[name.slice(1, -1)];
  }
  if (typeof name === "string" && name.trim()) return name.trim().slice(0, 160);
}
async function iconData(m: Manifest) {
  if (typeof m.icon !== "string" || !/\.(png|jpe?g|webp)$/i.test(m.icon)) return;
  const bytes = await asset(m.dir, m.icon);
  if (!bytes) return;
  const header = bytes.subarray(0, 12).toString("hex");
  const type = header.startsWith("89504e470d0a1a0a")
    ? "png"
    : header.startsWith("ffd8ff")
      ? "jpeg"
      : header.startsWith("52494646") && header.endsWith("57454250")
        ? "webp"
        : undefined;
  if (type) return "data:image/" + type + ";base64," + bytes.toString("base64");
}

// Deduplicate across profiles, including missing requirements installed in
// a different profile. Broken optional assets must never block the manager.
export async function listings(snap: Snapshot): Promise<Listings> {
  const sources = new Map<string, Manifest>();
  for (const item of snap.items.values())
    for (const ext of item.installed.values()) {
      const manifest = manifests.get(ext);
      if (manifest && !sources.has(ext.id)) sources.set(ext.id, manifest);
    }
  const entries = [...sources];
  const result: Listings = {};
  let budget = 8 * 1024 * 1024;
  for (let start = 0; start < entries.length; start += 12) {
    await Promise.all(
      entries.slice(start, start + 12).map(async ([id, m]) => {
        const name = await displayName(m).catch(() => undefined);
        const icon = budget > 0 ? await iconData(m).catch(() => undefined) : undefined;
        const entry: Listing = {};
        if (name) entry.name = name;
        if (icon && icon.length <= budget) {
          budget -= icon.length;
          entry.icon = icon;
        }
        if (entry.name || entry.icon) result[id] = entry;
      }),
    );
  }
  return result;
}
