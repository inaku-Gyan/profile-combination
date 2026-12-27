import type { Disposable, ExtensionContext } from "vscode";
import { expect, test, vi } from "vite-plus/test";
import { activate } from "../../src/extension.js";

const host = vi.hoisted(() => ({
  ExtensionMode: { Test: 3 },
  commands: {
    registerCommand: vi.fn<(id: string, run: () => unknown) => Disposable>(),
  },
  window: { showInformationMessage: vi.fn() },
}));

vi.mock("vscode", () => host);

test("activation registers validation, management, sync and restore without starting any of them", () => {
  const registration = { dispose: vi.fn() };
  host.commands.registerCommand.mockReturnValue(registration);
  const subscriptions: Disposable[] = [];
  activate({ subscriptions } as ExtensionContext);

  expect(host.window.showInformationMessage).not.toHaveBeenCalled();
  expect(subscriptions).toContain(registration);
  expect(host.commands.registerCommand).toHaveBeenCalledTimes(4);

  expect(host.commands.registerCommand.mock.calls.map(([id]) => id)).toEqual([
    "profileCombination.validate",
    "profileCombination.manage",
    "profileCombination.sync",
    "profileCombination.restore",
  ]);
});
