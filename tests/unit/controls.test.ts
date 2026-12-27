import { deflateRawSync, inflateRawSync } from "node:zlib";
import { expect, test } from "vite-plus/test";
import { apply, saveConfig } from "../../src/apply.js";
import { config, fromSettings, globalConfig } from "../../src/config.js";
import { preview } from "../../src/plan.js";
import { snapshot } from "../../src/snapshot.js";
import { decode, encode, stateKey } from "../../src/state.js";
import { validate } from "../../src/validation.js";
import { fixture, source, sources } from "./fixtures.js";

test("resource options round trip independently and store the new definition", async () => {
  const f = await fixture({ Base: { "files.exclude": { "**/*.js": true } }, Work: {} });
  const options = {
    sources: [source("Base")],
    settings: {
      ignore: ["editor.minimap.enabled", ["[python]", "editor.wordWrap"]],
      remove: ["editor.fontSize"],
    },
    extensions: { ignore: ["pub.LOCAL"], remove: ["pub.other"] },
  };
  await saveConfig(await snapshot(f.env), "Work", options);
  const data = await f.get("Work");
  expect(data).toEqual({
    ...sources("Base"),
    "profileCombination.settings": options.settings,
    "profileCombination.extensions": { ignore: ["pub.local"], remove: ["pub.other"] },
  });
  const current = await snapshot(f.env);
  const result = await apply(current, preview(current));
  expect(result.every((r) => r.ok)).toBe(true);
  const saved = await f.get("Work");
  expect(saved["files.exclude"]).toEqual({ "**/*.js": true });
  const state = decode(saved)!;
  expect(state.definition).toMatchObject({
    settings: options.settings,
    extensions: data["profileCombination.extensions"],
  });
  expect(decode({ [stateKey]: encode(state) })).toEqual(state);
});

test("obsolete keys have no effect and version 1 cannot be rewritten", async () => {
  const old = {
    "profileCombination.exclude": { settings: ["font"] },
    "profileCombination.mergeRules": { x: "deep" },
  };
  expect(fromSettings(old)).toEqual(config({}));
  expect(globalConfig(old)).toEqual(globalConfig({}));
  const f = await fixture({ Base: { font: 14 }, Work: { ...sources("Base"), ...old } });
  const snap = await snapshot(f.env);
  const plan = preview(snap).plans[0]!;
  const current = JSON.parse(inflateRawSync(Buffer.from(encode(plan.state), "base64")).toString());
  expect(current.v).toBe(2);
  const legacy = deflateRawSync(JSON.stringify({ ...current, v: 1 })).toString("base64");
  const before = { ...(await f.get("Work")), [stateKey]: legacy };
  await f.put("Work", before);
  const report = await validate(f.env);
  expect(report.findings.filter((x) => x.category === "warning")).toHaveLength(2);
  expect(
    report.findings.some((x) => x.category === "error" && x.message.includes("unsupported")),
  ).toBe(true);
  const invalid = await snapshot(f.env);
  await expect(apply(invalid, preview(invalid))).rejects.toThrow();
  expect(await f.get("Work")).toEqual(before);
});

test("only global settings accept merge rules and application objects cannot remove", () => {
  expect(() => config({ settings: { mergeRules: {} } })).toThrow();
  expect(() =>
    globalConfig({ "profileCombination.global.extensions": { mergeRules: {} } }),
  ).toThrow();
  expect(() => globalConfig({ "profileCombination.global.settings": { remove: [] } })).toThrow();
  expect(() => config({ extensions: { ignore: [["pub.name"]] } })).toThrow();
});
