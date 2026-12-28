import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import type { SettingsDiff } from "./profileSettings.js";

const scheme = "profile-combination-diff";

export async function reviewSettings(diff: SettingsDiff, owner: vscode.WebviewPanel) {
  const { profile, mode, left, right, warnings } = diff;
  const apply = mode === "apply";
  const base = scheme + ":/" + randomUUID() + "/";
  const original = vscode.Uri.parse(base + (apply ? "Current settings.json" : "Local rules.json"));
  const modified = vscode.Uri.parse(base + (apply ? "After apply.json" : "After import.json"));
  const documents = new Map([
    [original.toString(), left],
    [modified.toString(), right],
  ]);
  const tabs = vscode.window.tabGroups;
  function matches(tab: vscode.Tab) {
    const input = tab.input;
    return (
      input instanceof vscode.TabInputTextDiff &&
      input.original.toString() === original.toString() &&
      input.modified.toString() === modified.toString()
    );
  }
  let finish!: (ok: boolean) => void;
  const response = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  function decide(ok: boolean) {
    const tab = tabs.activeTabGroup.activeTab;
    if (tab && matches(tab)) finish(ok);
  }
  const subscriptions = [
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent(uri) {
        const value = documents.get(uri.toString());
        return value && JSON.stringify(value, null, 2) + "\n";
      },
    }),
    vscode.commands.registerCommand("profileCombination.confirmSettings", () => decide(true)),
    vscode.commands.registerCommand("profileCombination.cancelSettings", () => decide(false)),
    tabs.onDidChangeTabs((e) => {
      if (e.closed.some(matches)) finish(false);
    }),
    owner.onDidDispose(() => finish(false)),
  ];
  try {
    const title =
      profile + (apply ? " · Current settings → After apply" : " · Local rules → After import");
    await vscode.commands.executeCommand("vscode.diff", original, modified, title, {
      preview: false,
    });
    if (warnings.length) void vscode.window.showWarningMessage(warnings.join("\n"));
    return await response;
  } finally {
    for (const sub of subscriptions) sub.dispose();
    const open = tabs.all.flatMap((group) => group.tabs.filter(matches));
    if (open.length) await tabs.close(open);
  }
}
