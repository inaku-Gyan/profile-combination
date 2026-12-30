import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionContext } from "vscode";
import { expect, test, vi } from "vite-plus/test";
import { activate } from "../../src/extension.js";
import { Session, type View } from "../../src/session.js";
import { extensionId } from "../../src/config.js";
import { fixture, root, source } from "./fixtures.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

function panel() {
  let close!: () => void;
  let change!: () => void;
  let send!: (message: unknown) => Promise<void>;
  const post = vi.fn();
  return {
    webview: {
      html: "",
      postMessage: post,
      onDidReceiveMessage: (listener: typeof send) => (send = listener),
    },
    active: true,
    visible: true,
    onDidChangeViewState: (listener: typeof change) => (change = listener),
    onDidDispose: (listener: typeof close) => (close = listener),
    send: (message: unknown) => send(message),
    dispose: () => close(),
    reveal: vi.fn(() => change()),
  };
}
const host = vi.hoisted(() => ({
  create: vi.fn<() => ReturnType<typeof panel>>(),
  probe: vi.fn(),
  signal: vi.fn<(signal: AbortSignal) => void>(),
  run: vi.fn(),
  execute: vi.fn(),
  navigate: vi.fn<(id: string) => Promise<void>>(),
  commands: new Map<string, () => Promise<unknown>>(),
}));
vi.mock("../../src/settingsEditor.js", () => ({
  settingsEditors: (_context: unknown, _paths: unknown, open: (id: string) => Promise<void>) => {
    host.navigate.mockImplementation(open);
    return { resources: () => [], validate: vi.fn() };
  },
}));
vi.mock("vscode", () => ({
  ExtensionMode: { Test: 3 },
  UIKind: { Desktop: 1 },
  ViewColumn: { Active: 1 },
  env: { uiKind: 1, appRoot: "test-app" },
  Uri: { parse: String, joinPath: (...args: string[]) => args.join("/") },
  window: {
    createWebviewPanel: host.create,
    registerUriHandler: vi.fn(),
    showErrorMessage: vi.fn(),
  },
  commands: {
    executeCommand: host.execute,
    registerCommand: (id: string, run: () => Promise<unknown>) => host.commands.set(id, run),
  },
  workspace: {
    textDocuments: [],
    registerTextDocumentContentProvider: vi.fn(),
    fs: {
      readFile: async (uri: string) => {
        if (uri === "test/media/panel.css") return readFile("media/panel.css");
        if (uri.startsWith("test/")) return Buffer.from(uri);
        return Buffer.from(
          uri.endsWith("/profile")
            ? '{"properties":{"font":{}}}'
            : '{"properties":{"font":{},"app":{}}}',
        );
      },
    },
  },
}));
vi.mock("../../src/marketplace.js", () => ({
  builtinIds: async () => new Set(),
  desktopProbe: (_dir: string, _root: string, _exe: string, signal: AbortSignal) => {
    host.signal(signal);
    return host.probe;
  },
}));
vi.mock(import("../../src/extensions.js"), async (actual) => ({
  ...(await actual()),
  desktopRunner: () => host.run,
}));

const base = { "profileCombination.sources": [source("Base", false, true)] };
const request = { action: "preview", id: "Base", resource: "extensions" };
async function manager(doc: object = base) {
  vi.clearAllMocks();
  const f = await fixture({ Base: root, Vue: doc });
  host.create.mockImplementation(panel);
  const api = activate({
    extensionMode: 3,
    subscriptions: [],
    extensionUri: "test",
    extensionPath: join(f.extensions, extensionId + "-1.0.0"),
    globalStorageUri: { scheme: "file", fsPath: join(f.user, "globalStorage", extensionId) },
  } as unknown as ExtensionContext)!;
  const open = host.commands.get("profileCombination.manage")!;
  await open();
  const first = host.create.mock.results[0]!.value as ReturnType<typeof panel>;
  return { f, api, open, first };
}

async function start(ids = ["org.tool"]) {
  const doc = { ...base, "profileCombination.extensions": { install: ids } };
  const { f, api, open, first } = await manager(doc);
  const probe = deferred();
  const started = deferred();
  host.probe.mockImplementation(async () => {
    started.resolve();
    await probe.promise;
    throw new Error("Offline");
  });
  await first.send({ action: "ready" });
  const checking = first.send({ ...request, previewId: 1 });
  await started.promise;
  const signal = host.signal.mock.calls[0]![0];
  async function finish() {
    probe.resolve();
    await checking;
    expect(host.run).not.toHaveBeenCalled();
    expect(await f.get("Vue")).toEqual(doc);
  }
  return { open, first, finish, signal, api };
}

test("the manager ships all panel assets in the document with a fresh nonce on reopen", async () => {
  const { first, open } = await manager();
  const { html } = first.webview;
  first.dispose();
  await open();
  const next = host.create.mock.results[1]!.value as ReturnType<typeof panel>;
  next.dispose();

  const nonce = html.match(/script-src 'nonce-([^']+)'/)?.[1];
  expect(nonce).toBeTruthy();
  expect(next.webview.html).not.toContain(nonce!);
  expect(html).toContain(`style-src 'nonce-${nonce}'`);
  expect(html).toContain(`<style nonce="${nonce}">`);
  expect(html).toContain(`<script nonce="${nonce}"`);
  expect(html).toContain("default-src 'none'");
  expect(html).not.toMatch(/unsafe-inline|<link\b|url\((?!["']?data:)/);
  const encoded = (path: string) => Buffer.from("test/" + path).toString("base64");
  expect(html).toContain("data:text/javascript;base64," + encoded("dist/ui/panel.js"));
  expect(html).toContain("data:font/ttf;base64," + encoded("dist/ui/codicon.ttf"));
  expect(html).toContain("data:image/png;base64," + encoded("media/icon.png"));
});

test("closing during the initial profile read lets a new panel start immediately", async () => {
  const { api, first, open } = await manager();
  const old = api.session()!;
  const pending = deferred();
  vi.spyOn(old, "panelMessage").mockImplementationOnce(async () => {
    await pending.promise;
    return { view: old.view(), listings: undefined };
  });
  const loading = first.send({ action: "ready" });
  first.dispose();
  await open();
  expect(host.create).toHaveBeenCalledTimes(2);
  const next = host.create.mock.results[1]!.value as ReturnType<typeof panel>;
  try {
    await first.send({ action: "ready" });
    expect(api.ready()).toBe(false);
    await next.send({ action: "ready" });
    const write = deferred();
    vi.spyOn(api.session()!, "handle").mockImplementationOnce(() => write.promise);
    const saving = next.send({ action: "save" });
    pending.resolve();
    await loading;
    await host.navigate("Base");
    expect(api.ready()).toBe(true);
    expect(first.webview.postMessage).not.toHaveBeenCalled();
    expect(next.webview.postMessage).toHaveBeenCalledOnce();
    write.resolve();
    await saving;
  } finally {
    next.dispose();
  }
});

test("a settings shortcut only reveals the panel while checking a preview or saving", async () => {
  const { first, signal, finish } = await start();
  const post = first.webview.postMessage;
  post.mockClear();
  await host.navigate("Vue");
  expect(first.reveal).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
  expect(signal.aborted).toBe(false);
  await finish();
  await first.send({ action: "refresh" });
  post.mockClear();
  const saving = first.send({
    action: "save",
    id: "Vue",
    part: "metadata",
    config: { id: "vue", root: false, sources: base["profileCombination.sources"] },
  });
  await host.navigate("Base");
  await saving;
  expect(first.reveal).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({
      view: expect.objectContaining({
        results: [{ name: "Vue", ok: true, message: "Metadata saved." }],
      }),
    }),
  );
  await host.navigate("Base");
  expect(post).toHaveBeenLastCalledWith({ openSettings: "Base" });
  first.dispose();
});

test.each([true, false])(
  "Manage Profiles reopens when closing an Apply preview (probe finished: %s)",
  async (finished) => {
    const { open, first, finish, signal } = await start();
    if (finished) {
      await finish();
    }
    first.dispose();
    await open();
    expect(host.create).toHaveBeenCalledTimes(2);
    expect(signal.aborted).toBe(!finished);
    const next = host.create.mock.results[1]!.value as ReturnType<typeof panel>;
    await next.send({ action: "ready" });
    expect(next.webview.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "manage" }),
    );
    await finish();
    expect(next.webview.postMessage).toHaveBeenCalledOnce();
  },
);

test("returning to a busy preview updates only the window marker and ignores older lookups", async () => {
  const { first, signal, finish } = await start();
  const post = first.webview.postMessage;
  post.mockClear();
  const slow = deferred();
  const started = deferred();
  const entry = { command: "profileCombination.manage" };
  const key = "profileCombination.windowProfileIds";
  let selected: string[] = [];
  let pending = true;
  host.execute.mockImplementation(async (command, _, ids) => {
    if (command === "setContext") {
      selected = ids ?? [];
      return;
    }
    if (pending) {
      pending = false;
      started.resolve();
      await slow.promise;
      return [{ ...entry, precondition: `currentProfile in '${key}'` }];
    }
    const op = selected.includes("Vue") ? "in" : "not in";
    return [{ ...entry, precondition: `currentProfile ${op} '${key}'` }];
  });
  try {
    first.reveal();
    await started.promise;
    first.reveal();
    slow.resolve();
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith({ windowProfile: "Vue" }));
    expect(post).toHaveBeenCalledOnce();
    host.execute.mockRejectedValue(new Error("Unavailable"));
    first.reveal();
    await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith({ windowProfile: null }));
    expect(post).toHaveBeenCalledTimes(2);
    expect(signal.aborted).toBe(false);
  } finally {
    host.execute.mockReset();
    await finish();
  }
});

test("only a visible manager renews its badge, without repeating the lookup", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  host.execute.mockImplementation(async (command) =>
    command === "_getAllCommands"
      ? [
          {
            command: "profileCombination.manage",
            precondition: "currentProfile in 'profileCombination.windowProfileIds'",
          },
        ]
      : undefined,
  );
  const { first, finish } = await start();
  const post = first.webview.postMessage;
  try {
    const marker = { windowProfile: "__default__profile__" };
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(marker));
    host.execute.mockClear();
    post.mockClear();
    vi.advanceTimersByTime(2000);
    expect(post).toHaveBeenCalledExactlyOnceWith(marker);
    first.visible = false;
    vi.advanceTimersByTime(6000);
    expect(post).toHaveBeenCalledOnce();
    first.visible = true;
    first.dispose();
    vi.advanceTimersByTime(6000);
    expect(post).toHaveBeenCalledOnce();
    expect(host.execute).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    host.execute.mockReset();
    await finish();
  }
});

test("Cancel stops queued probes and a late response cannot replace the management view", async () => {
  const { first, finish, signal, api } = await start(["org.a", "org.b", "org.c", "org.d"]);
  const post = first.webview.postMessage;
  expect(post.mock.calls.map(([message]) => message.partial).filter(Boolean)).toEqual([
    expect.objectContaining({
      canApply: false,
      prepared: false,
      plans: [expect.objectContaining({ missing: ["org.a", "org.b", "org.c", "org.d"] })],
    }),
  ]);
  expect(post).toHaveBeenLastCalledWith({
    previewId: 1,
    progress: { checked: 0, total: 4, active: ["org.a", "org.b", "org.c"] },
  });
  await first.send({ action: "cancelPreview", previewId: 1 });
  expect(signal.aborted).toBe(true);
  await first.send({ action: "refresh" });
  expect(api.session()?.view().target).toBeUndefined();
  post.mockClear();
  await finish();
  expect(host.probe).toHaveBeenCalledTimes(3);
  expect(post).not.toHaveBeenCalled();
  expect(api.session()?.view().target).toBeUndefined();
});

const ui = { open: async () => {}, confirm: async () => true };

test("local changes and pending removals appear before probes, ready rows resolve while siblings wait", async () => {
  const key = "profileCombination.extensions";
  const f = await fixture({
    Base: root,
    Work: {
      ...base,
      font: 14,
      "profileCombination.settings": { override: { font: 16 } },
      [key]: { install: ["org.fast"] },
    },
    Slow: { ...base, [key]: { install: ["org.slow"] } },
    Failure: { ...base, [key]: { install: ["org.fail"] } },
  });
  await f.installed("Work", ["org.extra", "org.helper"]);
  const slow = deferred(),
    started = deferred(),
    ready = deferred();
  const run = vi.fn();
  const probe = vi.fn(async (id: string) => {
    if (id === "org.slow") await slow.promise;
    if (id === "org.fail") throw new Error("Timed out");
    return {
      id,
      version: "1",
      origin: "gallery" as const,
      verified: true,
      protected: false,
      pack: [],
      requires: id === "org.fast" ? ["org.helper"] : [],
    };
  });
  const updates: View[] = [];
  const session = await Session.start({ ...f.env, run, probe: () => probe });
  const pending = session.handle(request, ui, {
    signal: new AbortController().signal,
    progress: () => {},
    partial(view) {
      if (!updates.length) {
        expect(probe).not.toHaveBeenCalled();
        started.resolve();
      }
      updates.push(view);
      if (view.plans.find((p) => p.id === "Failure")?.summary.skips.length) ready.resolve();
    },
  });
  await started.promise;
  const first = updates[0]!.plans.find((p) => p.id === "Work")!;
  expect(first.summary.settings).toEqual([]);
  expect(first.pendingRemovals).toEqual(["org.extra", "org.helper"]);
  expect(first.removed).toEqual([]);
  expect(first.summary.clearsExtensions).toBe(false);
  await ready.promise;
  const latest = updates.at(-1)!;
  expect(updates.every((view) => !view.canApply && !view.prepared)).toBe(true);
  expect(latest.plans.find((p) => p.id === "Work")).toMatchObject({
    pendingRemovals: [],
    removed: ["org.extra"],
    summary: {
      extensions: expect.arrayContaining([
        expect.objectContaining({
          id: "org.helper",
          action: "keep",
          reason: "Required by org.fast",
        }),
        expect.objectContaining({ id: "org.fast", action: "install", version: "1" }),
      ]),
    },
  });
  expect(latest.plans.find((p) => p.id === "Failure")?.summary.skips).toEqual([
    { ids: ["org.fail"], reason: "Timed out" },
  ]);
  expect(latest.plans.find((p) => p.id === "Slow")?.missing).toEqual(["org.slow"]);
  await expect(session.handle({ action: "apply", mode: "apply" }, ui)).rejects.toThrow(/Review/);
  slow.resolve();
  await pending;
  expect(session.view()).toMatchObject({ ready: 2, canApply: true, prepared: true });
  expect(run).not.toHaveBeenCalled();
  expect((await f.get("Work")).font).toBe(14);
});

test("stopping a fresh check leaves no way to submit the last completed plan", async () => {
  const f = await fixture({
    Base: root,
    Work: { ...base, "profileCombination.extensions": { install: ["org.tool"] } },
  });
  const run = vi.fn();
  const session = await Session.start({
    ...f.env,
    run,
    probe: () => async (id) => ({
      id,
      version: "1",
      origin: "gallery",
      verified: true,
      protected: false,
      pack: [],
      requires: [],
    }),
  });
  await session.handle(request, ui);
  expect(session.view().canApply).toBe(true);
  const controller = new AbortController();
  await expect(
    session.handle(request, ui, {
      signal: controller.signal,
      progress: () => {},
      partial: () => controller.abort(),
    }),
  ).rejects.toThrow(/abort/i);
  expect(session.view().canApply).toBe(false);
  await expect(session.handle({ action: "apply", mode: "apply" }, ui)).rejects.toThrow(/Review/);
  expect(run).not.toHaveBeenCalled();
});

test("restarting preview reports new dependencies and ignores an older late failure", async () => {
  const { first, finish, signal, api } = await start();
  host.probe.mockImplementation(async (id: string) => ({
    id,
    version: "1",
    origin: "gallery",
    verified: true,
    protected: false,
    pack: [],
    requires: id === "org.tool" ? ["org.dep"] : [],
  }));
  const post = first.webview.postMessage;
  post.mockClear();
  await first.send({ ...request, previewId: 2 });
  expect(signal.aborted).toBe(true);
  expect(post).toHaveBeenCalledWith({
    previewId: 2,
    progress: { checked: 1, total: 2, active: ["org.dep"] },
  });
  expect(post).toHaveBeenLastCalledWith(
    expect.objectContaining({
      previewId: 2,
      view: expect.objectContaining({ prepared: true, canApply: true }),
    }),
  );
  post.mockClear();
  await finish();
  expect(post).not.toHaveBeenCalled();
  expect(api.session()?.view().prepared).toBe(true);
});
