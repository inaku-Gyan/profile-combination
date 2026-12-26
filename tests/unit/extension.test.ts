import type { Disposable, ExtensionContext } from "vscode";
import { expect, test, vi } from "vite-plus/test";
import { activate } from "../../src/extension.js";

const host = vi.hoisted(() => ({
  version: "1.120.0",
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
  expect(host.commands.registerCommand).toHaveBeenCalledExactlyOnceWith(
    "profileCombination.selfCheck",
    expect.any(Function),
  );
  expect(subscriptions).toEqual([registration]);

  const run = host.commands.registerCommand.mock.calls[0]![1];
  const message = run();
  expect(message).toContain(host.version);
  expect(host.window.showInformationMessage).toHaveBeenCalledExactlyOnceWith(message);
});
