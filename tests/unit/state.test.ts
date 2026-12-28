import { deflateRawSync, inflateRawSync } from "node:zlib";
import { expect, test } from "vite-plus/test";
import { digests, fingerprint, type Units } from "../../src/graph.js";
import { decode, encode, stateKey, type State } from "../../src/state.js";
import { settingContent, unit } from "../../src/units.js";

function baseline(a: Units, u: Units, o: Units): State {
  return {
    actual: digests(a),
    upstream: digests(u),
    own: digests(o),
    ignore: [],
    remove: [],
    tracksSettings: true,
    tracksExtensions: true,
    tracksDefaultSettings: false,
    shared: [],
    globalExtensions: [],
    content: settingContent(a),
  };
}
test("v4 distinguishes missing, literal null, repeated values, strings and extension membership", () => {
  const values = [
    undefined,
    0,
    null,
    true,
    [],
    {},
    { "x.y": [1, 2] },
    "=",
    "#",
    ["="],
    fingerprint(1),
  ];
  const a: Units = new Map(),
    u: Units = new Map(),
    o: Units = new Map();
  let i = 0;
  for (const x of values)
    for (const y of values)
      for (const z of values) {
        const k = unit("x." + i++);
        if (x !== undefined) a.set(k, x);
        if (y !== undefined) u.set(k, y);
        if (z !== undefined) o.set(k, z);
      }
  for (let mask = 1; mask < 8; mask++) {
    if (mask & 1) a.set("id." + mask, true);
    if (mask & 2) u.set("id." + mask, true);
    if (mask & 4) o.set("id." + mask, true);
  }
  const b = baseline(a, u, o);
  const full = encode(b),
    short = encode(b, a);
  expect(short.length).toBeLessThan(full.length);
  for (const text of [full, short]) expect(decode({ [stateKey]: text })).toEqual(b);
});
test("only matching current values are eligible for raw storage", () => {
  const k = unit("font"),
    a = new Map([[k, 18]]);
  const b = baseline(a, new Map([[k, "masked source"]]), new Map([[k, "pending edit"]]));
  for (const actual of [a, new Map([[k, "unseen"]])]) {
    const body = inflateRawSync(Buffer.from(encode(b, actual), "base64")).toString();
    expect(body).not.toMatch(/masked source|pending edit|unseen|definition|sources/);
  }
});
test("missing state alone means initial enrollment. Reject v2, corrupt, oversized and noncanonical input", () => {
  expect(decode({})).toBeUndefined();
  const zip = (v: unknown) => deflateRawSync(JSON.stringify(v)).toString("base64");
  const valid = encode(baseline(new Map(), new Map(), new Map()));
  const header = {
    v: 4,
    a: true,
    c: fingerprint(1),
    t: true,
    d: false,
    i: [],
    m: [],
    s: [],
    g: [],
  };
  for (const bad of [
    null,
    "",
    "!",
    zip({ v: 2 }),
    zip({ ...header, r: [[unit("x"), null, "="]] }),
    zip({ ...header, r: [["evil", 1]] }),
    zip({
      ...header,
      r: [
        ["a.b", 1],
        ["a.b", 2],
      ],
    }),
    valid + "AAAA",
    zip("X".repeat(8 * 1024 * 1024)),
  ])
    expect(() => decode({ [stateKey]: bad })).toThrow(/profileCombination\.state/);
});
