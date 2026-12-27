import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  check,
  controlKey,
  isExtension,
  object,
  prefix,
  settingName,
  type Document,
} from "./config.js";
import { fingerprint, setting, type Digests, type Units } from "./graph.js";
import { pathOf, unit } from "./units.js";

export const stateKey = prefix + "state";
export interface State {
  actual: Digests;
  upstream: Digests;
  own: Digests;
  remove: string[];
  ignore: string[];
  globalExtensions: string[];
  tracksSettings: boolean;
  tracksExtensions: boolean;
  tracksDefaultSettings: boolean;
  shared: string[];
  content: string;
}
const limit = 8 * 1024 * 1024;
const hash = (v: unknown): v is string => typeof v === "string" && /^[\w-]{43}$/.test(v);

function validKey(key: unknown): key is string {
  if (typeof key !== "string") return false;
  if (!setting(key)) return isExtension(key) && key === key.toLowerCase();
  const path = pathOf(key);
  return (
    Array.isArray(path) &&
    path.length > 0 &&
    path.length <= 64 &&
    path.every((x) => typeof x === "string") &&
    unit(path) === key &&
    !controlKey(settingName(path) ?? "")
  );
}

// A row describes one unit once. null is missing, [value] is an actual value
// (including [null]), "=" reuses that column. No other column stores raw values.
function rows(state: State, actual: Units, maxRaw: number) {
  const { actual: a, upstream: u, own: o } = state;
  const keys = new Set([...Object.keys(a), ...Object.keys(u), ...Object.keys(o)]);
  return [...keys].sort().map((k) => {
    if (!setting(k)) return [k, (a[k] ? 1 : 0) | (u[k] ? 2 : 0) | (o[k] ? 4 : 0)];
    const raw = actual.get(k);
    const useRaw =
      maxRaw > 0 &&
      raw !== undefined &&
      a[k] === fingerprint(raw) &&
      JSON.stringify(raw).length <= maxRaw;
    const ref = (value: string | undefined) => (!value ? null : value === a[k] ? "=" : value);
    const row: unknown[] = [k, useRaw ? [raw] : (a[k] ?? null), ref(u[k]), ref(o[k])];
    while (row.at(-1) === null) row.pop();
    return row;
  });
}

export function encode(state: State, actual: Units = new Map()) {
  let best: string | undefined;
  for (const maxRaw of actual.size ? [0, 40, Infinity] : [0]) {
    const raw = Buffer.from(
      JSON.stringify({
        v: 4,
        a: state.tracksSettings,
        r: rows(state, actual, maxRaw),
        i: state.ignore,
        m: state.remove,
        g: state.globalExtensions,
        t: state.tracksExtensions,
        d: state.tracksDefaultSettings,
        s: state.shared,
        c: state.content,
      }),
    );
    if (raw.length > limit) continue;
    const candidate = deflateRawSync(raw).toString("base64");
    if (best === undefined || candidate.length < best.length) best = candidate;
  }
  check(best, "Profile state exceeds the 8 MiB uncompressed limit.");
  return best;
}

function keys(value: unknown, valid: (x: unknown) => boolean = validKey): string[] {
  check(
    Array.isArray(value) && value.every(valid) && new Set(value).size === value.length,
    "Invalid state keys.",
  );
  return value as string[];
}
function unpack(text: unknown): State {
  check(
    typeof text === "string" && text.length < 2 * limit && text.length > 0,
    "Invalid encoding.",
  );
  const bytes = Buffer.from(text, "base64");
  check(bytes.toString("base64") === text, "Invalid encoding.");
  // Node returns the engine with info enabled. Its synchronous type only declares Buffer.
  const raw = inflateRawSync(bytes, { maxOutputLength: limit, info: true }) as unknown as {
    engine: { bytesWritten: number };
    buffer: Buffer;
  };
  check(raw.engine.bytesWritten === bytes.length, "Trailing bytes.");
  const v: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.buffer));
  check(
    object(v) &&
      v.v === 4 &&
      typeof v.a === "boolean" &&
      Object.keys(v).length === 10 &&
      typeof v.d === "boolean" &&
      Array.isArray(v.r) &&
      hash(v.c) &&
      typeof v.t === "boolean",
    "Unsupported format.",
  );
  const result: State = {
    actual: {},
    upstream: {},
    own: {},
    ignore: keys(v.i),
    remove: keys(v.m),
    shared: keys(v.s, (x) => typeof x === "string"),
    globalExtensions: keys(v.g, isExtension),
    tracksSettings: v.a,
    tracksExtensions: v.t,
    tracksDefaultSettings: v.d,
    content: v.c,
  };
  const seen = new Set<string>();
  for (const row of v.r) {
    check(Array.isArray(row) && validKey(row[0]) && !seen.has(row[0]), "Invalid state row.");
    const key = row[0];
    seen.add(key);
    if (!setting(key)) {
      const flags: unknown = row[1];
      check(
        row.length === 2 &&
          typeof flags === "number" &&
          Number.isInteger(flags) &&
          flags > 0 &&
          flags < 8,
        "Invalid extension flags.",
      );
      if (flags & 1) result.actual[key] = "installed";
      if (flags & 2) result.upstream[key] = "installed";
      if (flags & 4) result.own[key] = "installed";
      continue;
    }
    check(row.length >= 2 && row.length <= 4 && row.at(-1) !== null, "Invalid columns.");
    const a: unknown = row[1];
    if (Array.isArray(a)) {
      check(a.length === 1, "Invalid comparison value.");
      result.actual[key] = fingerprint(a[0]);
    } else if (a !== null) {
      check(hash(a), "Invalid comparison digest.");
      result.actual[key] = a;
    }
    for (const [index, column] of [
      [2, result.upstream],
      [3, result.own],
    ] as const) {
      const ref: unknown = row[index];
      if (ref == null) continue;
      const value = ref === "=" ? result.actual[key] : ref;
      check(hash(value), "Invalid comparison reference.");
      column[key] = value;
    }
  }
  return result;
}

export function decode(data: Document): State | undefined {
  if (!Object.hasOwn(data, stateKey)) return;
  try {
    return unpack(data[stateKey]);
  } catch {
    throw new Error(
      "Unreadable or unsupported profileCombination.state. Expected a valid v4 baseline (at most 8 MiB).",
    );
  }
}
