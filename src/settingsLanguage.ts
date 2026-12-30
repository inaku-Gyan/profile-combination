import { basename, dirname } from "node:path";
import type { Node } from "jsonc-parser";
import * as vscode from "vscode";
import { configured, languageServiceKey, settingsTree, type TextSpan } from "./config.js";
import { builtIn } from "./profiles.js";
import { inspectSettings, type Inspection } from "./settingOrigins.js";
import { differenceMarkers, settingAt } from "./settingPositions.js";

export function pathKey(file: string) {
  return process.platform === "win32" ? file.toLowerCase() : file;
}

function range(doc: vscode.TextDocument, span: TextSpan) {
  return new vscode.Range(doc.positionAt(span.offset), doc.positionAt(span.offset + span.length));
}

type Documents = Map<vscode.TextDocument, string>;

export function settingsLanguage(
  paths: { user: string; storage: string },
  readApplication: () => Promise<string[]>,
) {
  const warnings = vscode.languages.createDiagnosticCollection("profileCombination.settings");
  const results = new Map<vscode.TextDocument, { tree: Node; inspection: Inspection }>();
  let documents: Documents = new Map();
  let application: string[] | undefined;
  let generation = 0;
  let running: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  function enabled() {
    return vscode.workspace.getConfiguration().get<boolean>(languageServiceKey) !== false;
  }

  function invalidate() {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    results.clear();
    warnings.clear();
  }

  async function check(run: number) {
    const drafts = new Map<string, string>();
    const targets = [];
    for (const [doc, id] of documents) {
      const text = doc.getText();
      if (doc.isDirty) drafts.set(pathKey(doc.uri.fsPath), text);
      if (id !== builtIn && !configured(text)) continue;
      const tree = settingsTree(text, () => {});
      if (tree) targets.push({ doc, id, text, tree });
    }
    if (!targets.length) return;
    let inspect: Awaited<ReturnType<typeof inspectSettings>>;
    try {
      const keys = application ?? (await readApplication());
      if (run !== generation) return;
      application = keys;
      inspect = await inspectSettings({
        ...paths,
        application,
        buffer: (file) => drafts.get(pathKey(file)),
      });
    } catch {
      // Never reuse a previous comparison after a failed schema or registry read.
      inspect = () => ({
        draft: false,
        differences: [],
        describe: () => [
          "Cannot trace this setting. Run Validate Configuration to check local profiles.",
        ],
      });
    }
    if (run !== generation) return;
    for (const { doc, id, tree, text } of targets) {
      if (doc.isClosed) continue;
      const inspection = inspect(id, text);
      if (!inspection) continue;
      results.set(doc, { tree, inspection });
      const messages = differenceMarkers(tree, inspection.differences).map((m) => {
        const diagnostic = new vscode.Diagnostic(
          range(doc, m),
          m.message + (inspection.draft ? " Includes unsaved settings." : ""),
          vscode.DiagnosticSeverity.Warning,
        );
        diagnostic.source = "Profile Combination · Settings";
        diagnostic.code = "difference";
        return diagnostic;
      });
      warnings.set(doc.uri, messages);
    }
  }

  function refresh(delay = 0) {
    invalidate();
    if (!enabled() || !documents.size) return;
    if (delay) {
      timer = setTimeout(() => refresh(), delay);
      return;
    }
    running = check(generation);
    return running;
  }
  function changed() {
    void refresh(250);
  }

  const subscriptions: vscode.Disposable[] = [
    warnings,
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (documents.has(document)) changed();
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (documents.has(doc)) changed();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(languageServiceKey)) void refresh();
    }),
    vscode.extensions.onDidChange(() => {
      application = undefined;
      changed();
    }),
    vscode.languages.registerHoverProvider(
      ["file", "vscode-userdata", "untitled"].map((scheme) => ({
        scheme,
        pattern: "**/settings.json",
      })),
      {
        async provideHover(doc, position, token) {
          if (!documents.has(doc) || !enabled()) return;
          const version = doc.version;
          if (timer) void refresh();
          await running;
          if (token.isCancellationRequested || version !== doc.version) return;
          const result = results.get(doc);
          if (!result) return;
          const { tree, inspection } = result;
          const target = settingAt(tree, doc.offsetAt(position));
          if (!target) return;
          const body = new vscode.MarkdownString("**Profile Combination**");
          for (const line of inspection.describe(target.path))
            body.appendMarkdown("\n\n").appendText(line);
          // appendText escapes profile names but also makes every space nonbreaking.
          body.value = body.value.replaceAll("&nbsp;", " ");
          if (inspection.draft) body.appendMarkdown("\n\n*Includes unsaved settings.*");
          return new vscode.Hover(body, range(doc, target.span));
        },
      },
    ),
  ];

  // Closed ancestors, global rules and bindings can all change the result.
  for (const [folder, pattern] of [
    [paths.user, "settings.json"],
    [paths.user, "profiles/*/settings.json"],
    [dirname(paths.storage), basename(paths.storage) + "/bindings.json"],
  ] as const) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(folder), pattern),
    );
    subscriptions.push(
      watcher,
      watcher.onDidChange(changed),
      watcher.onDidCreate(changed),
      watcher.onDidDelete(changed),
    );
  }

  return {
    track(next: Documents, keys?: string[] | null) {
      documents = next;
      // A failed Validate has no verified schema. Discard the previous scope
      // and require a successful fresh read before reporting any differences.
      if (keys !== undefined) application = keys ?? undefined;
      return refresh();
    },
    dispose() {
      invalidate();
      for (const sub of subscriptions) sub.dispose();
    },
  };
}
