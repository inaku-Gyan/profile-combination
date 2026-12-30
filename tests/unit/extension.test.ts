import { join } from "node:path";
import type { Disposable, ExtensionContext } from "vscode";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { Session } from "../../src/session.js";
import { activate, inspect } from "../../src/extension.js";
import { windowProfile } from "../../src/windowProfile.js";
import { extensionId } from "../../src/config.js";
import { fixture } from "./fixtures.js";

const host = vi.hoisted(() => ({
  ExtensionMode: { Test: 3 },
  ExtensionKind: { UI: 1, Workspace: 2 },
  UIKind: { Desktop: 1 },
  env: { openExternal: vi.fn(), uiKind: 1, remoteName: "wsl", appRoot: "test-app" },
  Uri: { parse: (value: string) => value },
  workspace: {
    textDocuments: [],
    onDidOpenTextDocument: vi.fn(),
    onDidCloseTextDocument: vi.fn(),
    registerTextDocumentContentProvider: vi.fn(),
    fs: { readFile: vi.fn<(uri: string) => Promise<Uint8Array>>() },
  },
  commands: {
    executeCommand: vi.fn(),
    registerCommand: vi.fn<(id: string, run: () => unknown) => Disposable>(),
  },
  window: {
    tabGroups: { all: [], onDidChangeTabs: vi.fn() },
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

test("activation registers the commands without running validation or opening the manager", () => {
  const registration = { dispose: vi.fn() };
  host.commands.registerCommand.mockReturnValue(registration);
  const subscriptions: Disposable[] = [];
  activate({ subscriptions } as ExtensionContext);

  expect(host.window.showInformationMessage).not.toHaveBeenCalled();
  expect(subscriptions).toContain(registration);
  expect(host.commands.registerCommand.mock.calls.map(([id]) => id)).toEqual([
    "profileCombination.validate",
    "profileCombination.manage",
    "profileCombination.manageSettings",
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
        uri.endsWith("/default")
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

test("a persistent schema read error is retried and reported with recovery advice", async () => {
  const { api } = await wslWindow();
  vi.useFakeTimers();
  host.workspace.fs.readFile.mockRejectedValue(new Error("Access denied"));
  const result = expect(api.environment()).rejects.toThrow(/Access denied.*refresh/i);
  await Promise.all([result, vi.advanceTimersByTimeAsync(4000)]);
  expect(host.workspace.fs.readFile.mock.calls.length).toBeGreaterThan(2);
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["local", "wsl", "ssh-remote", "dev-container"])(
  "the %s window includes application-machine settings without excluding machine settings",
  async (kind) => {
    const { api } = await wslWindow();
    const previous = host.env.remoteName;
    const remote = kind === "local" ? "" : kind;
    host.env.remoteName = remote;
    try {
      const machine = ["security.allowedUNCHosts", "security.restrictUNCAccess"];
      const application = [
        "window.newWindowProfile",
        "settingsSync.ignoredSettings",
        "settingsSync.ignoredExtensions",
        "security.workspace.trust.untrustedFiles",
        "workbench.browser.searchEngine",
      ];
      const profile = ["editor.fontSize", "machine.example", "overridable.example", "[python]"];
      const all = [...application, ...machine, ...profile];
      host.workspace.fs.readFile.mockImplementation(async (uri) => {
        const keys = uri.endsWith("/profile")
          ? profile
          : uri.endsWith("/user") && remote
            ? [...application, "editor.fontSize"]
            : all;
        return Buffer.from(
          JSON.stringify({ properties: Object.fromEntries(keys.map((k) => [k, {}])) }),
        );
      });
      const env = await api.environment();
      expect(new Set(env.application)).toEqual(new Set([...application, ...machine]));
      expect(host.workspace.fs.readFile.mock.calls.flat().sort()).toEqual([
        "vscode://schemas/settings/default",
        "vscode://schemas/settings/profile",
      ]);
    } finally {
      host.env.remoteName = previous;
    }
  },
);

test("schema retries read both catalogs again after malformed, empty or inconsistent responses", async () => {
  const { api } = await wslWindow();
  vi.useFakeTimers();
  const responses = [
    ["{", "{}"],
    ['{"properties":{}}', '{"properties":{}}'],
    ['{"properties":{"app":{}}}', '{"properties":{"old":{}}}'],
    ['{"properties":{"font":{}}}', '{"properties":{"font":{}}}'],
    ['{"properties":{"app":{},"font":{}}}', '{"properties":{"font":{}}}'],
  ].flat();
  host.workspace.fs.readFile.mockImplementation(async () => Buffer.from(responses.shift()!));
  const result = expect(api.environment()).resolves.toMatchObject({ application: ["app"] });
  await Promise.all([result, vi.runAllTimersAsync()]);
  expect(responses).toEqual([]);
});

test("identical schemas never disable all application protections", async () => {
  const { api } = await wslWindow();
  vi.useFakeTimers();
  host.workspace.fs.readFile.mockResolvedValue(Buffer.from('{"properties":{"font":{}}}'));
  const result = expect(api.environment()).rejects.toThrow(/incomplete.*refresh/i);
  await Promise.all([result, vi.runAllTimersAsync()]);
  expect(host.workspace.fs.readFile).toHaveBeenCalledTimes(12);
});

test("a WSL workspace host cannot access desktop profiles", async () => {
  const { api } = await wslWindow(host.ExtensionKind.Workspace);
  await expect(api.environment()).rejects.toThrow(/local desktop/);
  expect(host.workspace.fs.readFile).not.toHaveBeenCalled();
});

test("only a confirmed native ID marks the window, even across profile changes", async () => {
  const ids = ["__default__profile__", "a", "-12ef", "b", "c", "d", "e"];
  const key = "profileCombination.windowProfileIds";
  let active: string;
  let candidates: string[] | undefined;
  const run = host.commands.executeCommand;
  run.mockImplementation(async (command, arg, value) => {
    if (command === "setContext" && arg === key) {
      candidates = value;
      return;
    }
    if (command !== "_getAllCommands" || arg !== true) return;
    const op = candidates?.includes(active) ? "in" : "not in";
    return [
      { command: "other" },
      { command: "profileCombination.manage", precondition: `currentProfile ${op} '${key}'` },
    ];
  });
  for (active of ids) {
    expect(await windowProfile(ids)).toBe(active);
    expect(candidates).toBeUndefined();
    run.mockClear();
    expect(await windowProfile(ids, active)).toBe(active);
    expect(run.mock.calls).toEqual([
      ["setContext", key, [active]],
      ["_getAllCommands", true],
      ["setContext", key, undefined],
    ]);
  }
  active = "b";
  expect(await windowProfile(ids, "a")).toBe("b");
  active = "temporary";
  expect(await windowProfile(ids, "b")).toBeUndefined();
  expect(await windowProfile(["__default__profile__"])).toBeUndefined();
  expect(candidates).toBeUndefined();
});

test("unavailable or ambiguous command data hides the marker and clears the context", async () => {
  const run = host.commands.executeCommand;
  const command = "profileCombination.manage";
  const match = {
    command,
    precondition: "currentProfile in 'profileCombination.windowProfileIds'",
  };
  for (const result of [
    null,
    [],
    [match, match],
    [{ command, precondition: "unknown" }],
    new Error(),
  ]) {
    run.mockClear().mockImplementation(async (name) => {
      if (name !== "_getAllCommands") return;
      if (result instanceof Error) throw result;
      return result;
    });
    expect(await windowProfile(["a", "b"], "a")).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenLastCalledWith(
      "setContext",
      "profileCombination.windowProfileIds",
      undefined,
    );
  }
});

test("manager shortcuts call fixed native commands without discarding the review", async () => {
  const f = await fixture({ A: { "profileCombination.settings": { override: {} }, font: 14 } });
  const s = await Session.start(f.env);
  const before = s.view();
  for (const action of ["validate", "extension"])
    await inspect({ action, id: "pub.name", command: "other" }, s);
  expect(host.commands.executeCommand.mock.calls).toEqual([
    ["profileCombination.validate"],
    ["extension.open", "pub.name"],
  ]);
  expect(host.env.openExternal).not.toHaveBeenCalled();
  expect(s.view()).toEqual(before);
  expect(before.canApply).toBe(false);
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
