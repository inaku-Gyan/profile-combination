import { expect, test } from "vite-plus/test";
import { apply } from "../../src/apply.js";
import { preview } from "../../src/plan.js";
import { Session } from "../../src/session.js";
import { snapshot } from "../../src/snapshot.js";
import { unit } from "../../src/units.js";
import { validate } from "../../src/validation.js";
import { fixture, source, sources } from "./fixtures.js";

const ui = { confirm: async () => true, open: async () => {} };
async function initial(data: Record<string, unknown>) {
  const f = await fixture(data);
  const s = await snapshot(f.env);
  const b = preview(s);
  expect(b.pending).toBe(0);
  expect((await apply(s, b)).every((r) => r.ok)).toBe(true);
  return f;
}
test.each([
  [{ font: 16 }, { font: 14, tabs: 2 }, false],
  [{ font: 16 }, { font: 16 }, false],
  [{ font: 16 }, { font: 18 }, true],
  [{ font: 16 }, {}, true],
  [{}, { font: 18 }, true],
  [{}, {}, false],
])("only incompatible edits require resolution %j vs %j", async (a, b, conflict) => {
  const f = await initial({ Base: { font: 14 }, Work: sources("Base") });
  await f.put("Base", { ...(await f.get("Base")), font: undefined, ...a });
  await f.put("Work", { ...(await f.get("Work")), font: undefined, ...b });
  const batch = preview(await snapshot(f.env));
  expect(batch.errors.size).toBe(0);
  expect(batch.conflicts).toEqual(conflict ? [{ path: ["Base", "Work"], key: unit("font") }] : []);
  const findings = (await validate(f.env)).findings;
  expect(findings).toHaveLength(conflict ? 1 : 0);
  if (conflict)
    expect(findings[0]).toMatchObject({
      category: "blocker",
      message: expect.stringContaining("font"),
    });
});
test("an upstream choice determines the next offer, unrelated choices survive and only a resolved batch writes", async () => {
  const f = await initial({ Base: { font: 14 }, Python: sources("Base"), Work: sources("Python") });
  for (const [name, delta] of [
    ["Base", { font: 16 }],
    ["Python", { font: 18 }],
    ["Work", { tabs: 2 }],
  ] as const)
    await f.put(name, { ...(await f.get(name)), ...delta });
  const s = await Session.start(f.env);
  const pick = (id: string, key: string, choice: string) =>
    s.handle({ action: "choose", id, key: unit(key), choice }, ui);
  const row = (key: string) =>
    s
      .view()
      .plans.find((p) => p.id === "Work")!
      .rows.find((r) => r.key === unit(key));
  expect(s.view().conflicts).toEqual([{ path: ["Base", "Python"], key: "font" }]);
  expect(row("font")?.waitingFor).toBe("Python");
  await pick("Work", "tabs", "override");
  await pick("Python", "font", "override");
  expect(row("font")).toMatchObject({ upstream: 18, choice: undefined });
  await pick("Work", "font", "inherit");
  expect(s.view().canApply).toBe(true);
  await pick("Python", "font", "inherit");
  expect(row("font")).toMatchObject({ upstream: 16, choice: undefined });
  expect(row("tabs")?.choice).toBe("override");
  await expect(s.handle({ action: "apply" }, ui)).rejects.toThrow();
  await pick("Work", "font", "inherit");
  await s.handle({ action: "apply" }, ui);
  expect(await f.get("Work")).toMatchObject({ tabs: 2, font: 16 });
  expect((await f.get("Python")).font).toBe(16);
});
test("only overlapping units conflict, including replacement of their parent", async () => {
  const key = "files.exclude";
  const f = await initial({ A: { [key]: { a: 1, b: 1 } }, B: sources("A") });
  await f.put("A", { ...(await f.get("A")), [key]: { a: 2, b: 1 } });
  await f.put("B", { ...(await f.get("B")), [key]: { a: 1, b: 2 } });
  expect(preview(await snapshot(f.env)).conflicts).toEqual([]);
  await f.put("A", { ...(await f.get("A")), [key]: null });
  const b = preview(await snapshot(f.env));
  expect(b.conflicts).toEqual([{ key: unit(key), path: ["A", "B"] }]);
  expect(b.plans[0]?.rows[0]).toMatchObject({
    local: { a: 1, b: 2 },
    upstream: null,
    choice: undefined,
  });
});
test("closed resource paths and later explicit sources mask an earlier change", async () => {
  const f = await initial({
    A: { font: 14 },
    Later: { font: 16 },
    B: sources("A", "Later"),
    C: { "profileCombination.sources": [source("A", false, true)] },
  });
  await f.put("A", { ...(await f.get("A")), font: 17 });
  for (const name of ["B", "C"]) await f.put(name, { ...(await f.get(name)), font: 18 });
  const b = preview(await snapshot(f.env));
  expect(b.conflicts).toEqual([]);
  expect(b.plans.find((p) => p.item.p.id === "B")?.rows[0]?.upstream).toBe(16);
});

test("adding a higher-priority source hides an edit from a lower-priority source", async () => {
  const f = await initial({
    Base: { font: 14 },
    Other: { font: 20 },
    Work: sources("Base"),
  });
  await f.put("Base", { ...(await f.get("Base")), font: 16 });
  await f.put("Work", { ...(await f.get("Work")), ...sources("Base", "Other"), font: 18 });
  const batch = preview(await snapshot(f.env));
  expect(batch.plans[0]?.rows[0]).toMatchObject({
    choice: undefined,
    provider: "Other",
    upstream: 20,
    local: 18,
  });
  expect(batch.conflicts).toEqual([]);
  expect((await validate(f.env)).findings).toEqual([]);
});

test("a later source dropping its own value can reveal a conflicting earlier value", async () => {
  const f = await initial({
    Base: { font: 14 },
    Other: { font: 20 },
    Work: sources("Base", "Other"),
  });
  await f.put("Other", { ...(await f.get("Other")), font: undefined });
  await f.put("Work", { ...(await f.get("Work")), font: 18 });
  const batch = preview(await snapshot(f.env));
  expect(batch.plans[0]?.rows[0]?.upstream).toBe(14);
  expect(batch.conflicts).toEqual([{ key: unit("font"), path: ["Other", "Work"] }]);
});
