import type { Disposable, ExtensionContext } from "vscode";
import { expect, test, vi } from "vite-plus/test";
import { activate } from "../../src/extension.js";

const host = vi.hoisted(() => ({
  version: "1.120.0",
  ExtensionMode: { Test: 3 },
  commands: {
    registerCommand: vi.fn<(id: string, run: () => string) => Disposable>(),
  },
  window: { showInformationMessage: vi.fn() },
}));

vi.mock("vscode", () => host);

test("activation registers a disposable command and waits for the user before notifying", () => {
  const registration = { dispose: vi.fn() };
  host.commands.registerCommand.mockReturnValue(registration);
  const subscriptions: Disposable[] = [];
  activate({ subscriptions } as ExtensionContext);

  expect(host.window.showInformationMessage).not.toHaveBeenCalled();
  expect(host.commands.registerCommand).toHaveBeenCalledWith(
    "profileCombination.selfCheck",
    expect.any(Function),
  );
  expect(subscriptions).toContain(registration);
  expect(host.commands.registerCommand).toHaveBeenCalledTimes(3);

  const run = host.commands.registerCommand.mock.calls[0]![1];
  const message = run();
  expect(message).toContain(host.version);
  expect(host.window.showInformationMessage).toHaveBeenCalledWith(message);
});
