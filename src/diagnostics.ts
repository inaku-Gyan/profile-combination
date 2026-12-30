import { dirname, normalize } from "node:path";
import * as vscode from "vscode";
import { reason } from "./config.js";
import type { Environment } from "./snapshot.js";
import { validate, type Category, type Finding, type Report } from "./validation.js";

const title = "Profile Combination";
const labels: Record<Category, string> = {
  error: "Configuration error",
  warning: "Warning",
  blocker: "Sync blocker",
};

function pathKey(path: string) {
  return normalize(process.platform === "win32" ? path.toLowerCase() : path);
}

function local(uri: vscode.Uri) {
  return !uri.authority && ["file", "vscode-userdata", "untitled"].includes(uri.scheme);
}

function document(file: string) {
  const key = pathKey(file);
  return vscode.workspace.textDocuments.find(
    (d) => local(d.uri) && d.isDirty && pathKey(d.uri.fsPath) === key,
  );
}

function format(finding: Finding) {
  return labels[finding.category] + " · " + finding.profile + " · " + finding.message;
}

function counts(report: Report) {
  return {
    checked: report.checked,
    errors: report.findings.filter((f) => f.category === "error").length,
    warnings: report.findings.filter((f) => f.category === "warning").length,
    blockers: report.findings.filter((f) => f.category === "blocker").length,
  };
}

function amount(count: number, label: string) {
  return count + " " + label + (count === 1 ? "" : "s");
}

function pendingMessage(count: number) {
  return amount(count, "extension") + " pending verification";
}

function comparisonSummary({ differences, incomplete }: Report) {
  let profiles = 0,
    settings = 0,
    extensions = 0,
    pending = 0;
  for (const row of differences) {
    if (row.settings || row.extensions) profiles++;
    settings += row.settings;
    extensions += row.extensions;
    pending += row.pending;
  }
  const parts: string[] = [];
  if (profiles) {
    const subject =
      profiles === 1
        ? "1 profile differs from its definition"
        : profiles + " profiles differ from their definitions";
    parts.push(
      subject + " — " + amount(settings, "setting") + ", " + amount(extensions, "extension") + ".",
    );
  }
  if (pending) parts.push(pendingMessage(pending) + ".");
  if (incomplete) parts.push("Definition comparison incomplete.");
  return parts.join(" ") || "No definition differences found.";
}

function comparisonLine(row: Report["differences"][number]) {
  const parts = [row.profile];
  for (const resource of ["settings", "extensions"] as const) {
    const unavailable = row.unavailable.includes(resource);
    if (!unavailable || row[resource])
      parts.push(amount(row[resource], resource === "settings" ? "setting" : "extension"));
    if (unavailable)
      parts.push(
        resource === "settings"
          ? "Settings comparison incomplete"
          : "Extension comparison incomplete",
      );
  }
  if (row.pending) parts.push(pendingMessage(row.pending));
  return parts.join(" · ");
}

export class ValidationCommand implements vscode.Disposable {
  private problems = vscode.languages.createDiagnosticCollection("profileCombination");
  private output = vscode.window.createOutputChannel(title);
  private listeners: vscode.Disposable[] = [];
  private generation = 0;

  private clear() {
    this.generation++;
    for (const sub of this.listeners.splice(0)) sub.dispose();
    this.problems.clear();
    this.output.clear();
  }
  dispose() {
    this.clear();
    this.problems.dispose();
    this.output.dispose();
  }

  // A single source edit can invalidate diagnostics on several other profiles.
  // Discard the report as a unit, without launching a new check.
  private watch(files: Set<string>) {
    const paths = new Set([...files].map(pathKey));
    const invalidate = (uri: vscode.Uri) => {
      if (local(uri) && paths.has(pathKey(uri.fsPath))) this.clear();
    };
    const dirty = new Set([...files].map(document).filter((d) => d !== undefined));
    this.listeners.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length) invalidate(e.document.uri);
      }),
      vscode.workspace.onDidSaveTextDocument((d) => invalidate(d.uri)),
      vscode.workspace.onDidCloseTextDocument((d) => {
        if (dirty.has(d)) invalidate(d.uri);
      }),
    );
    for (const dir of new Set([...files].map((file) => dirname(file)))) {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(dir), "*"),
      );
      this.listeners.push(
        watcher,
        watcher.onDidChange(invalidate),
        watcher.onDidCreate(invalidate),
        watcher.onDidDelete(invalidate),
      );
    }
  }

  private publish(report: Report, summary: string) {
    const groups = new Map<string, vscode.Diagnostic[]>();
    this.output.appendLine(summary);
    for (const row of report.differences) this.output.appendLine(comparisonLine(row));
    for (const finding of report.findings) {
      const { location: at, category } = finding;
      const message = format(finding);
      this.output.appendLine(
        message + (at ? " · " + at.file + ":" + (at.line + 1) + ":" + (at.character + 1) : ""),
      );
      if (!at) continue;
      const range = new vscode.Range(at.line, at.character, at.line, at.character + at.length);
      const severity =
        category === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
      const diagnostic = new vscode.Diagnostic(range, message, severity);
      diagnostic.source = title;
      diagnostic.code = category === "blocker" ? "sync" : "configuration";
      const entries = groups.get(at.file) ?? [];
      entries.push(diagnostic);
      groups.set(at.file, entries);
    }
    for (const [file, items] of groups)
      this.problems.set(document(file)?.uri ?? vscode.Uri.file(file), items);
    return groups.size > 0;
  }

  async run(desktop: () => Promise<Environment>) {
    this.clear();
    const current = this.generation;
    let report: Report;
    const versions = new Map<string, number | undefined>();
    try {
      const env = await desktop();
      report = await validate(env, (file) => {
        const draft = document(file);
        versions.set(file, draft?.version);
        return draft?.getText();
      });
    } catch (error) {
      report = {
        checked: 0,
        files: new Set(),
        differences: [],
        incomplete: true,
        findings: [
          {
            profile: "Local desktop",
            category: "blocker",
            message: "Validation could not finish. " + reason(error),
          },
        ],
      };
    }
    if (current !== this.generation) return;
    for (const [file, version] of versions) {
      if (document(file)?.version !== version) {
        void vscode.window.showWarningMessage(
          "Settings changed during validation. Run Validate Configuration again.",
        );
        return;
      }
    }
    const result = counts(report);
    const detail = report.findings.length
      ? [
          amount(result.errors, "configuration error"),
          amount(result.warnings, "warning"),
          amount(result.blockers, "sync blocker"),
        ].join(" · ")
      : "No configuration issues found";
    const summary =
      title +
      " checked " +
      amount(result.checked, "profile") +
      ". " +
      detail +
      ". " +
      comparisonSummary(report);
    const hasProblems = this.publish(report, summary);
    if (report.files.size) this.watch(report.files);
    const options = hasProblems ? ["Show Problems", "Show Report"] : ["Show Report"];
    const response = result.errors
      ? vscode.window.showErrorMessage(summary, ...options)
      : report.findings.length
        ? vscode.window.showWarningMessage(summary, ...options)
        : vscode.window.showInformationMessage(summary, ...options);
    void response.then((action) => {
      if (current !== this.generation) return;
      if (action === "Show Problems")
        void vscode.commands.executeCommand("workbench.actions.view.problems");
      if (action === "Show Report") this.output.show(true);
    });
    return result;
  }
}
