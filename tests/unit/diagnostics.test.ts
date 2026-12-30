import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { ValidationCommand } from "../../src/diagnostics.js";
import { fixture, root, source, sources } from "./fixtures.js";

const host = vi.hoisted(() => ({
  info: vi.fn().mockResolvedValue("Show Report"),
  warn: vi.fn().mockResolvedValue(undefined),
  error: vi.fn().mockResolvedValue(undefined),
  show: vi.fn(),
  append: vi.fn(),
  clear: vi.fn(),
  problems: vi.fn(),
  change: vi.fn<(file: string) => void>(),
}));
vi.mock("vscode", () => {
  const subscribe = () => ({ dispose() {} });
  const file = (fsPath: string) => ({ fsPath, scheme: "file" });
  return {
    Uri: { file },
    RelativePattern: class {},
    Range: class {},
    Diagnostic: class {},
    DiagnosticSeverity: { Warning: 1, Error: 0 },
    languages: {
      createDiagnosticCollection: () => ({ ...subscribe(), set: host.problems, clear() {} }),
    },
    window: {
      createOutputChannel: () => ({
        ...subscribe(),
        appendLine: host.append,
        clear: host.clear,
        show: host.show,
      }),
      showInformationMessage: host.info,
      showWarningMessage: host.warn,
      showErrorMessage: host.error,
    },
    workspace: {
      textDocuments: [],
      onDidChangeTextDocument: subscribe,
      onDidSaveTextDocument: subscribe,
      onDidCloseTextDocument: subscribe,
      createFileSystemWatcher: () => ({
        ...subscribe(),
        onDidChange(listener: (uri: unknown) => void) {
          host.change.mockImplementation((path) => listener(file(path)));
          return subscribe();
        },
        onDidCreate: subscribe,
        onDidDelete: subscribe,
      }),
    },
  };
});

afterEach(() => vi.clearAllMocks());

const settings = "profileCombination.settings";
const extensions = "profileCombination.extensions";
const output = () => host.append.mock.calls.map(([text]) => text).join("\n");

test("a clean configuration with differences offers a report without publishing diagnostics", async () => {
  const f = await fixture({
    Work: { [settings]: { override: { "editor.fontSize": 16 } }, "editor.fontSize": 14 },
  });
  const command = new ValidationCommand();
  const result = await command.run(async () => f.env);
  expect(result).toEqual({ checked: 2, errors: 0, warnings: 0, blockers: 0 });
  expect(host.info).toHaveBeenCalledWith(
    "Profile Combination checked 2 profiles. No configuration issues found. 1 profile differs from its definition — 1 setting, 0 extensions.",
    "Show Report",
  );
  expect(host.show).toHaveBeenCalledWith(true);
  expect(host.problems).not.toHaveBeenCalled();
  expect(output()).toContain("Work · 1 setting · 0 extensions");
  expect(output()).not.toMatch(/editor.fontSize|14|16/);
  host.clear.mockClear();
  host.change(f.path("Work"));
  expect(host.clear).toHaveBeenCalledOnce();
  command.dispose();
});

test("the notification counts affected profiles once and lists pending extensions separately", async () => {
  const f = await fixture({
    Base: { ...root, "private.key": "private value" },
    Work: {
      "profileCombination.sources": [source("Base", true, true)],
      [extensions]: { remove: ["org.remove"] },
    },
    Review: sources("Work"),
  });
  await f.installed("Base", ["org.required"]);
  await f.installed("Work", ["org.remove", "org.possible"]);
  const command = new ValidationCommand();
  await command.run(async () => ({ ...f.env, run: vi.fn() }));
  expect(host.info).toHaveBeenCalledWith(
    expect.stringContaining(
      "2 profiles differ from their definitions — 2 settings, 2 extensions. 1 extension pending verification.",
    ),
    "Show Report",
  );
  expect(output()).toContain("Work · 1 setting · 2 extensions · 1 extension pending verification");
  expect(output()).toContain("Review · 1 setting · 0 extensions");
  expect(output()).not.toMatch(/org\.|private/);
  command.dispose();
});

test("a stale notification cannot reveal an outdated report after an installation changes", async () => {
  const f = await fixture({ Work: { [extensions]: { install: ["org.missing"] } } });
  const command = new ValidationCommand();
  let select!: (action: string) => void;
  const selection = new Promise<string>((resolve) => {
    select = resolve;
  });
  host.info.mockReturnValueOnce(selection);
  await command.run(async () => ({ ...f.env, run: vi.fn() }));
  host.change(join(f.profile("Work"), "extensions.json"));
  select("Show Report");
  await selection;
  expect(host.show).not.toHaveBeenCalled();
  command.dispose();
});

test("a verified match is distinct from an incomplete comparison or a pending extension", async () => {
  const f = await fixture({ Work: { [extensions]: { install: [] } } });
  const command = new ValidationCommand();
  await command.run(async () => f.env);
  expect(host.info).toHaveBeenCalledWith(
    expect.stringContaining("No definition differences found."),
    "Show Report",
  );
  await f.installed("Work", ["org.pending"]);
  await writeFile(join(f.extensions, "org.pending-1", "package.json"), "{");
  host.append.mockClear();
  await command.run(async () => f.env);
  expect(host.warn).toHaveBeenCalledWith(
    expect.stringContaining("1 extension pending verification."),
    "Show Problems",
    "Show Report",
  );
  expect(output()).not.toMatch(/profile differs|No definition differences/);
  host.append.mockClear();
  await command.run(async () => {
    throw new Error("Cannot read the desktop");
  });
  expect(host.warn).toHaveBeenLastCalledWith(
    expect.stringContaining("Definition comparison incomplete."),
    "Show Report",
  );
  expect(output()).not.toContain("No definition differences");
  command.dispose();
});

test("partial results retain configuration diagnostics and the usable part of a target", async () => {
  const f = await fixture({
    Work: {
      [settings]: { override: { a: true } },
      "profileCombination.sources": [source("Lost", false, true)],
    },
  });
  const command = new ValidationCommand();
  await command.run(async () => f.env);
  expect(host.error).toHaveBeenCalledWith(
    expect.stringContaining(
      "1 configuration error · 0 warnings · 0 sync blockers. 1 profile differs from its definition — 1 setting, 0 extensions. Definition comparison incomplete.",
    ),
    "Show Problems",
    "Show Report",
  );
  expect(host.problems).toHaveBeenCalledOnce();
  expect(output()).toContain("Missing source");
  expect(output()).toContain("Work · 1 setting · Extension comparison incomplete");
  command.dispose();
});
