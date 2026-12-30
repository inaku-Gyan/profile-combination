import { join } from "node:path";
import type { Uri } from "vscode";
import { expect, test, vi } from "vite-plus/test";
import { builtIn, registeredProfiles } from "../../src/profiles.js";
import { candidate, owner } from "../../src/settingsEditor.js";
import { fixture, root } from "./fixtures.js";

vi.mock("vscode", () => ({}));

test("title resources require a local user settings path and a registered file owner", async () => {
  const f = await fixture({ A: root, B: {}, C: {}, D: {}, E: {}, F: {} });
  await f.register(
    f.entries.map((p) => ({
      ...p,
      useDefaultFlags: { settings: p.name === "C", extensions: p.name === "D" },
      isInternal: p.name === "E",
      isTransient: p.name === "F",
    })),
  );
  const catalog = await registeredProfiles(f.user);
  const lookup = (fsPath: string, scheme = "file", authority = "") => {
    const uri = { fsPath, scheme, authority } as Uri;
    return candidate(f.user, uri) ? owner(catalog, fsPath) : undefined;
  };
  expect(lookup(f.path("Default"), "vscode-userdata")).toBe(builtIn);
  expect(lookup(f.path("A"), "file")).toBe("A");
  expect(lookup(f.path("B"), "untitled")).toBe("B");
  expect(lookup(f.path("D"))).toBe("D");
  for (const id of ["C", "E", "F", "missing"]) expect(lookup(f.path(id))).toBeUndefined();
  for (const scheme of ["vscode-remote", "git", "profile-combination-diff"])
    expect(lookup(f.path("A"), scheme)).toBeUndefined();
  expect(lookup(f.path("A"), "file", "other")).toBeUndefined();
  expect(lookup(join(f.dir, ".vscode", "settings.json"))).toBeUndefined();
  expect(lookup(join(f.user, "other", "A", "settings.json"))).toBeUndefined();
});
