import { join } from "node:path";
import type { Disposable, ExtensionContext } from "vscode";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Session } from "../../src/session.js";
import { activate, inspect } from "../../src/extension.js";
import { extensionId } from "../../src/config.js";
import { fixture } from "./fixtures.js";

const host = vi.hoisted(() => ({
  ExtensionMode: { Test: 3 },
  ExtensionKind: { UI: 1, Workspace: 2 },
  UIKind: { Desktop: 1 },
  env: { openExternal: vi.fn(), uiKind: 1, remoteName: "wsl", appRoot: "test-app" },
  Uri: { parse: (value: string) => value },
  workspace: {
    registerTextDocumentContentProvider: vi.fn(),
    fs: { readFile: vi.fn<(uri: string) => Promise<Uint8Array>>() },
  },
  commands: {
    executeCommand: vi.fn(),
    registerCommand: vi.fn<(id: string, run: () => unknown) => Disposable>(),
  },
  window: {
    showWarningMessage: vi.fn(),
    registerUriHandler: vi.fn(),
    showInformationMessage: vi.fn(),
  },
}));

vi.mock("vscode", () => host);
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

test("activation registers validation, management, apply and import without starting any of them", () => {
  const registration = { dispose: vi.fn() };
  host.commands.registerCommand.mockReturnValue(registration);
  const subscriptions: Disposable[] = [];
  activate({ subscriptions } as ExtensionContext);

  expect(host.window.showInformationMessage).not.toHaveBeenCalled();
  expect(subscriptions).toContain(registration);
  expect(host.commands.registerCommand).toHaveBeenCalledTimes(5);

  expect(host.commands.registerCommand.mock.calls.map(([id]) => id)).toEqual([
    "profileCombination.validate",
    "profileCombination.manage",
    "profileCombination.apply",
    "profileCombination.import",
    "profileCombination.showCliGuide",
  ]);
});

async function wslWindow(extensionKind = host.ExtensionKind.UI) {
  const f = await fixture({});
  const context = {
    subscriptions: [],
    extensionMode: host.ExtensionMode.Test,
    extension: { extensionKind },
    extensionPath: join(f.extensions, extensionId + "-0.1.0"),
    globalStorageUri: { scheme: "file", fsPath: join(f.user, "globalStorage", extensionId) },
  } as unknown as ExtensionContext;
  return { api: activate(context)!, user: f.user };
}

test("a WSL window waits for desktop settings schemas during startup", async () => {
  const { api, user } = await wslWindow();
  vi.useFakeTimers();
  host.workspace.fs.readFile
    .mockRejectedValueOnce(new Error("Unable to read file (EntryNotFound)"))
    .mockRejectedValueOnce(Object.assign(new Error("Not found"), { code: "FileNotFound" }))
    .mockImplementation(async (uri) =>
      Buffer.from(
        uri.endsWith("/user")
          ? '{"properties":{"shared":{},"font":{}}}'
          : '{"properties":{"font":{}}}',
      ),
    );
  const result = expect(api.environment()).resolves.toMatchObject({
    user,
    application: ["shared"],
  });
  await Promise.all([result, vi.runAllTimersAsync()]);
});

test("permanently unavailable schemas stop the command within a bounded wait", async () => {
  const { api } = await wslWindow();
  vi.useFakeTimers();
  host.workspace.fs.readFile.mockRejectedValue(new Error("Unable to read file (EntryNotFound)"));
  const result = expect(api.environment()).rejects.toThrow(/EntryNotFound/);
  await Promise.all([result, vi.advanceTimersByTimeAsync(4000)]);
});

test("a schema access error is reported immediately", async () => {
  const { api } = await wslWindow();
  vi.useFakeTimers();
  host.workspace.fs.readFile.mockRejectedValue(new Error("Access denied"));
  await expect(api.environment()).rejects.toThrow(/Access denied/);
  expect(vi.getTimerCount()).toBe(0);
});

test("a WSL workspace host cannot access desktop profiles", async () => {
  const { api } = await wslWindow(host.ExtensionKind.Workspace);
  await expect(api.environment()).rejects.toThrow(/local desktop/);
  expect(host.workspace.fs.readFile).not.toHaveBeenCalled();
});

test("manager shortcuts call fixed native commands without discarding the review", async () => {
  const f = await fixture({ A: { "profileCombination.settings": { override: {} }, font: 14 } });
  const s = await Session.start(f.env, "import");
  await s.handle(
    { action: "choose", id: "A", key: '["font"]', choice: "override" },
    { confirm: async () => true, open: async () => {} },
  );
  const before = s.view();
  for (const action of ["validate", "guide", "extension"])
    await inspect({ action, id: "pub.name", command: "other" }, s);
  expect(host.commands.executeCommand.mock.calls).toEqual([
    ["profileCombination.validate"],
    ["profileCombination.showCliGuide"],
    ["extension.open", "pub.name"],
  ]);
  expect(host.env.openExternal).not.toHaveBeenCalled();
  expect(s.view()).toEqual(before);
  expect(before.canApply).toBe(true);
});

test("native detail failure offers only the same Marketplace item, with an explicit choice", async () => {
  const s = await Session.start((await fixture({})).env);
  for (const id of [undefined, "a.b?x=1", "../../a.b", "https://example.org", "a.b#test"])
    await expect(inspect({ action: "extension", id }, s)).rejects.toThrow(/Invalid/);
  expect(host.commands.executeCommand).not.toHaveBeenCalled();
  const request = { action: "extension", id: "pub.some-tool", url: "https://example.org" };
  host.commands.executeCommand.mockRejectedValue(new Error("unavailable"));
  await inspect(request, s);
  expect(host.env.openExternal).not.toHaveBeenCalled();
  host.window.showWarningMessage.mockResolvedValue("Open Marketplace");
  host.env.openExternal.mockResolvedValue(true);
  await inspect(request, s);
  expect(host.env.openExternal.mock.calls).toEqual([
    ["https://marketplace.visualstudio.com/items?itemName=pub.some-tool"],
  ]);
});
