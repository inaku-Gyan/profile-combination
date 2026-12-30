import { expect, test } from "vite-plus/test";
import { parseSettings } from "../../src/config.js";
import { fieldSpecs, initialText, parseField, type Field } from "../../src/jsonFields.js";
import { fieldText, patchFields } from "../../src/ruleText.js";

test("the editor kind and empty policy are independent", () => {
  for (const type of ["array", "object"] as const) {
    const keep = { type, empty: "keep" } as const;
    const initial = type === "array" ? "[]" : "{}";
    expect(initialText(keep)).toBe(initial);
    for (const input of ["", "  \n\t", initial]) {
      expect(parseField(input, keep)).toEqual({
        text: initial,
        empty: true,
        value: JSON.parse(initial),
      });
      expect(parseField(input, { type, empty: "omit" }).value).toBeUndefined();
    }
    for (const other of ["null", '"x"', "true", "1", type === "array" ? "{}" : "[]"]) {
      expect(() => parseField(other, keep)).toThrow(type);
    }
  }
});
test("validate the entire input and keep JSONC inside the brackets", () => {
  const text = '[ // these keys are literal\n ["files.exclude", "**/out"],\n]';
  expect(parseField("/* paste */ " + text + " // end", fieldSpecs.ignore)).toEqual({
    text,
    value: [["files.exclude", "**/out"]],
    empty: false,
  });
  expect(parseField('{"a":[],"b":{},}', fieldSpecs.override).value).toEqual({ a: [], b: {} });
  expect(() => parseField('{"a":{"b":true,"b":false}}', fieldSpecs.override)).toThrow(
    /Duplicate JSON key/,
  );
  for (const value of ["[", "[] ,", "[] {}", "[1e999]", "/* unterminated"]) {
    expect(() => parseField(value, fieldSpecs.ignore)).toThrow(/Line/);
  }
});
test("editing a single value preserves siblings, BOM, line endings and opaque state", () => {
  const text =
    '\uFEFF{\r\n\t"profileCombination.state":{ /* opaque */ "v":0, },\r\n\t"profileCombination.settings": {\r\n\t\t"override": { "keep": 2 }, // sibling\r\n\t\t"ignore": [\r\n\t\t\t"old",\r\n\t\t], // after\r\n\t},\r\n}\r\n';
  const before = fieldText(text, ["ignore", "override", "remove"]);
  expect(before).toEqual({ override: '{ "keep": 2 }', ignore: '[\n\t"old",\n]' });
  const raw = '[\n\t// personal\n\t"old",\n]';
  const next = patchFields(text, new Map([["ignore", raw]]));
  expect(next).toBe(text.replace('"old"', '// personal\r\n\t\t\t"old"'));
  expect(fieldText(next, ["ignore"])).toEqual({ ignore: raw });
  expect(patchFields(next, new Map([["ignore", undefined]]))).toBe(
    text.replace('[\r\n\t\t\t"old",\r\n\t\t],', "").replace('"ignore": ', ""),
  );
});
test.each(["", ","])(
  "field updates and removals preserve enclosing objects and comments (%s)",
  (trailing) => {
    const parent = "profileCombination.global.settings";
    const file =
      '{\n  "' +
      parent +
      '": {\n    // before\n    "ignore": ["old"]' +
      trailing +
      ' // after\n  }, // adjacent\n  "keep": 1,\n}';
    const empty = patchFields(file, new Map([["settingsIgnore", undefined]]));
    expect(parseSettings(empty)).toEqual({ [parent]: {}, keep: 1 });
    for (const s of ["// before", "// after", "// adjacent"]) expect(empty).toContain(s);
    const fields = new Map<Field, string>([
      ["mergeRules", '{\n  // object\n  "my.map": "deep",\n}'],
      ["extensionsIgnore", '[\n  "pub.ext",\n]'],
      ["settingsIgnore", '["font"]'],
    ]);
    const added = patchFields(empty, fields);
    expect(fieldText(added, [...fields.keys()])).toEqual(Object.fromEntries(fields));
    expect(parseSettings(added)).toEqual({
      [parent]: { mergeRules: { "my.map": "deep" }, ignore: ["font"] },
      "profileCombination.global.extensions": { ignore: ["pub.ext"] },
      keep: 1,
    });
    const dropped = patchFields(
      added,
      new Map([
        ["mergeRules", undefined],
        ["settingsIgnore", undefined],
      ]),
    );
    expect(parseSettings(dropped)[parent]).toEqual({});
    expect(dropped).not.toContain("// object");
    expect(dropped).toContain("// after");
  },
);
test("a last field without a trailing comma leaves neighboring comments intact", () => {
  const text =
    '{"profileCombination.settings":{"override":{} /* left */, // middle\n "ignore":["a"] /* right */}}';
  const next = patchFields(text, new Map([["ignore", undefined]]));
  expect(parseSettings(next)).toEqual({ "profileCombination.settings": { override: {} } });
  expect(next).toContain("/* left */ // middle");
  expect(next).toContain("/* right */");
});

test("round-trip a multiline field in a compact file and retain comments outside the value", () => {
  const raw = '[\n  // inside\n  "x",\n]';
  const file = '{"profileCombination.settings":{"override":{}}}';
  const next = patchFields(file, new Map([["ignore", raw]]));
  expect(fieldText(next, ["ignore"])).toEqual({ ignore: raw });
  const cleared = patchFields(
    next.replace('"ignore":', '"ignore": /* outside */'),
    new Map([["ignore", undefined]]),
  );
  expect(cleared).toContain("/* outside */");
  expect(cleared).not.toContain("// inside");
  expect(parseSettings(cleared)).toEqual(parseSettings(file));
});
