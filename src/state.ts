import { deflateRawSync, inflateRawSync } from "node:zlib";
import { check, config, isExtension, object, prefix, type Document } from "./config.js";
import { setting, type Digests } from "./graph.js";
import type { Baseline, Definition } from "./merge.js";
import { pathOf, unit } from "./units.js";

export const stateKey = prefix + "state";
export interface Comparison {
  content: string;
  result: Digests;
  tracksExtensions: boolean;
}
// During a partial sync, successful items advance while recovery keeps the last complete definition.
export interface State extends Baseline, Comparison {
  recovery?: Definition | null;
  observed: Record<string, Comparison>;
  pending: string[];
  sourceOnly: boolean;
}
const maxBytes = 8 * 1024 * 1024;
export function encode(state: State) {
  const raw = Buffer.from(
    JSON.stringify({ ...state, v: 1 }, (_, value: unknown) =>
      value instanceof Map ? [...value] : value,
    ),
  );
  check(raw.length <= maxBytes, "Profile state is too large.");
  return deflateRawSync(raw).toString("base64");
}
function keyValid(key: unknown): key is string {
  if (typeof key !== "string") return false;
  if (!setting(key)) return isExtension(key);
  const path = pathOf(key);
  return (
    Array.isArray(path) &&
    path.length > 0 &&
    path.length < 64 &&
    path.every((k) => typeof k === "string") &&
    unit(path) === key &&
    !path[0]!.startsWith(prefix)
  );
}
function digestMap(v: unknown): v is Digests {
  return (
    object(v) &&
    Object.entries(v).every(
      ([k, d]) =>
        keyValid(k) &&
        typeof d === "string" &&
        (setting(k) ? /^[\w-]{43}$/.test(d) : d === "installed"),
    )
  );
}
function comparison(v: unknown): v is Comparison {
  return (
    object(v) &&
    typeof v.content === "string" &&
    /^[\w-]{43}$/.test(v.content) &&
    typeof v.tracksExtensions === "boolean" &&
    digestMap(v.result)
  );
}
function readDefinition(v: unknown): Definition {
  check(
    object(v) && Array.isArray(v.own) && Array.isArray(v.sources) && object(v.exclude),
    "Invalid profile definition.",
  );
  const { sources, exclude } = config({ sources: v.sources, exclude: v.exclude });
  const own = new Map<string, unknown>();
  for (const entry of v.own) {
    check(
      Array.isArray(entry) &&
        entry.length === 2 &&
        keyValid(entry[0]) &&
        !own.has(entry[0]) &&
        (setting(entry[0]) || entry[1] === "manual" || entry[1] === "gallery"),
      "Invalid local value.",
    );
    own.set(entry[0], entry[1]);
  }
  return { sources, exclude, own };
}
export function decode(data: Document): State | undefined {
  const text = data[stateKey];
  if (text === undefined || text === "") return;
  try {
    check(
      typeof text === "string" && text.length < 2 * maxBytes && /^[A-Za-z0-9+/]+={0,2}$/.test(text),
      "Invalid encoding.",
    );
    const v: unknown = JSON.parse(
      inflateRawSync(Buffer.from(text, "base64"), { maxOutputLength: maxBytes }).toString(),
    );
    check(
      object(v) &&
        v.v === 1 &&
        comparison(v) &&
        digestMap(v.upstream) &&
        object(v.observed) &&
        Object.values(v.observed).every(comparison) &&
        Array.isArray(v.installed) &&
        v.installed.every(isExtension) &&
        Array.isArray(v.pending) &&
        v.pending.every(isExtension) &&
        typeof v.sourceOnly === "boolean",
      "Invalid profile state.",
    );
    const state: State = {
      content: v.content,
      tracksExtensions: v.tracksExtensions,
      result: v.result,
      upstream: v.upstream,
      definition: readDefinition(v.definition),
      installed: v.installed,
      observed: v.observed as State["observed"],
      pending: v.pending,
      sourceOnly: v.sourceOnly,
    };
    if (v.globalExtensions !== undefined) {
      check(
        Array.isArray(v.globalExtensions) && v.globalExtensions.every(isExtension),
        "Invalid global extension IDs.",
      );
      state.globalExtensions = [
        ...new Set(v.globalExtensions.map((id) => id.toLowerCase())),
      ].sort();
    }
    if (v.recovery !== undefined)
      state.recovery = v.recovery === null ? null : readDefinition(v.recovery);
    return state;
  } catch {
    throw new Error(
      "Unreadable or unsupported profileCombination.state. Restore a valid setting before syncing.",
    );
  }
}
export function checkpoint(s: State | undefined) {
  return s && (s.recovery === undefined ? s.definition : (s.recovery ?? undefined));
}
