import * as vscode from "vscode";
import { check } from "./config.js";
import {
  referenceDocument,
  type ReferenceSection,
  type SettingsReference,
} from "./settingsReference.js";

const scheme = "profile-combination-rules";
const unavailable =
  "// Saved rules are unavailable. Check Default's settings and refresh the manager.\n{}\n";

export class ReferenceEditor {
  private readonly uri = vscode.Uri.from({ scheme, path: "/Built-in settings.jsonc" });
  private readonly changes = new vscode.EventEmitter<vscode.Uri>();
  private contents: ReturnType<typeof referenceDocument> | undefined;

  constructor(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      this.changes,
      vscode.workspace.registerTextDocumentContentProvider(scheme, {
        onDidChange: this.changes.event,
        provideTextDocumentContent: (uri) =>
          uri.toString() === this.uri.toString() ? (this.contents?.text ?? unavailable) : undefined,
      }),
    );
  }

  update(reference: SettingsReference | undefined) {
    const next = reference && referenceDocument(reference);
    if (next?.text === this.contents?.text) return;
    this.contents = next;
    this.changes.fire(this.uri);
  }

  async show(section: ReferenceSection) {
    check(this.contents, "Check Default's settings and refresh the manager.");
    const document = await vscode.workspace.openTextDocument(this.uri);
    // A pinned reference may have moved to another editor group.
    const group = vscode.window.tabGroups.all.find((group) =>
      group.tabs.some(
        ({ input }) =>
          input instanceof vscode.TabInputText && input.uri.toString() === this.uri.toString(),
      ),
    );
    const editor = await vscode.window.showTextDocument(document, {
      preview: true,
      viewColumn: group?.viewColumn ?? vscode.ViewColumn.Active,
    });
    const start = new vscode.Position(this.contents.sections[section], 2);
    editor.selection = new vscode.Selection(start, start);
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.AtTop);
  }
}
