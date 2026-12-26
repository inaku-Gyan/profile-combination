import * as vscode from "vscode";

export function activate(context: vscode.ExtensionContext): void {
  const selfCheck = vscode.commands.registerCommand("profileCombination.selfCheck", () => {
    const message = `Profile Combination is running in VS Code ${vscode.version}.`;
    void vscode.window.showInformationMessage(message);
    return message;
  });

  context.subscriptions.push(selfCheck);
}
