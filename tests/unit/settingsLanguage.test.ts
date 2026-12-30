import { expect, test, vi } from "vite-plus/test";
import type { TextDocument } from "vscode";
import { settingsLanguage } from "../../src/settingsLanguage.js";
import { fixture, root, sources } from "./fixtures.js";

const host = vi.hoisted(() => ({
  report: vi.fn(),
  clear: vi.fn(),
  enabled: true,
  config: vi.fn<() => void>(),
}));
vi.mock("vscode", () => {
  const subscribe = () => ({ dispose() {} });
  return {
    Uri: { file: String },
    RelativePattern: class {},
    Range: class {},
    Diagnostic: class {
      message: string;
      constructor(_range: unknown, message: string) {
        this.message = message;
      }
    },
    DiagnosticSeverity: { Warning: 1 },
    languages: {
      createDiagnosticCollection: () => ({ ...subscribe(), set: host.report, clear: host.clear }),
      registerHoverProvider: subscribe,
    },
    extensions: { onDidChange: subscribe },
    workspace: {
      getConfiguration: () => ({ get: () => host.enabled }),
      onDidChangeTextDocument: subscribe,
      onDidSaveTextDocument: subscribe,
      onDidChangeConfiguration: (listener: (event: unknown) => void) => {
        host.config.mockImplementation(() => listener({ affectsConfiguration: () => true }));
        return subscribe();
      },
      createFileSystemWatcher: () => ({
        ...subscribe(),
        onDidChange: subscribe,
        onDidCreate: subscribe,
        onDidDelete: subscribe,
      }),
    },
  };
});

test("a forced check uses fresh metadata, includes Default drafts and supersedes pending reads", async () => {
  const work = { ...sources("Base"), font: 14 };
  const f = await fixture({ Default: {}, Base: { ...root, font: 18 }, Work: work });
  const file = (id: string, value: unknown, isDirty = false) =>
    ({
      uri: { fsPath: f.path(id) },
      isDirty,
      getText: () => JSON.stringify(value),
      positionAt: (n: number) => n,
    }) as unknown as TextDocument;
  const doc = file("Work", work);
  const open = new Map([[doc, "Work"]]);
  let resolve!: (keys: string[]) => void;
  const promise = new Promise<string[]>((done) => {
    resolve = done;
  });
  const readApplication = vi.fn(() => promise);
  const service = settingsLanguage(f.env, readApplication);
  try {
    const pending = service.track(open);
    await service.track(open, ["font"]);
    expect(host.report).toHaveBeenCalledWith(doc.uri, []);
    resolve([]);
    await pending;
    expect(host.report).toHaveBeenCalledOnce();

    await service.track(open, []);
    expect(host.report).toHaveBeenLastCalledWith(doc.uri, [
      expect.objectContaining({ message: expect.stringContaining("update") }),
    ]);
    readApplication.mockRejectedValueOnce(new Error("Schema unavailable"));
    await service.track(open, null);
    expect(readApplication).toHaveBeenCalledTimes(2);
    expect(host.report).toHaveBeenLastCalledWith(doc.uri, []);
    const draft = file(
      "Default",
      { "profileCombination.global.settings": { ignore: ["font"] } },
      true,
    );
    await service.track(
      new Map([
        [draft, "__default__profile__"],
        [doc, "Work"],
      ]),
    );
    expect(host.report).toHaveBeenLastCalledWith(doc.uri, []);
    await f.put("Base", { ...root, font: 14 });
    await service.track(open, []);
    expect(host.report).toHaveBeenLastCalledWith(doc.uri, []);

    host.report.mockClear();
    host.clear.mockClear();
    const old = service.track(open);
    host.enabled = false;
    host.config();
    await old;
    expect(host.clear).toHaveBeenCalledTimes(2);
    expect(host.report).not.toHaveBeenCalled();
  } finally {
    host.enabled = true;
    service.dispose();
  }
});
