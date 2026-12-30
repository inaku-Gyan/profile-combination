import { randomBytes } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import * as vscode from "vscode";
import { check, extensionId, isExtension, object, reason } from "./config.js";
import { requestId, handleRequest } from "./cli.js";
import { guide, guideScheme } from "./guide.js";
import { operate } from "./operation.js";
import type { Direction } from "./merge.js";
import { ValidationCommand } from "./diagnostics.js";
import { builtinIds, desktopProbe } from "./marketplace.js";
import { desktopRunner } from "./extensions.js";
import { reviewSettings } from "./settingsDiff.js";
import { windowProfile } from "./windowProfile.js";
import { Session, type Interaction } from "./session.js";
import type { Environment } from "./snapshot.js";

async function readSchema(uri: vscode.Uri) {
  // A command can activate before VS Code registers its settings schemas.
  // Some desktop builds only include the missing-entry code in the message.
  for (const delay of [100, 200, 400, 800, 1600]) {
    try {
      return await vscode.workspace.fs.readFile(uri);
    } catch (error) {
      const missing =
        (object(error) && error.code === "FileNotFound") ||
        reason(error).includes("(EntryNotFound)");
      if (!missing) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return vscode.workspace.fs.readFile(uri);
}

async function schemaKeys(name: string) {
  const uri = vscode.Uri.parse("vscode://schemas/settings/" + name);
  const value: unknown = JSON.parse(Buffer.from(await readSchema(uri)).toString());
  check(
    object(value) && object(value.properties),
    "Unable to identify application-level settings.",
  );
  return new Set(Object.keys(value.properties));
}

function localPaths(context: vscode.ExtensionContext) {
  const storage = context.globalStorageUri.fsPath;
  const user = dirname(dirname(storage));
  check(
    vscode.env.uiKind === vscode.UIKind.Desktop &&
      (!vscode.env.remoteName || context.extension.extensionKind === vscode.ExtensionKind.UI) &&
      ["file", "vscode-userdata"].includes(context.globalStorageUri.scheme) &&
      !context.globalStorageUri.authority &&
      basename(storage).toLowerCase() === extensionId &&
      basename(dirname(storage)) === "globalStorage" &&
      basename(user) === "User",
    "Open Profile Combination on the local desktop. Its VS Code user directory could not be verified.",
  );
  return { user, storage };
}

async function desktop(context: vscode.ExtensionContext): Promise<Environment> {
  const { user, storage } = localPaths(context);
  const [all, profile] = await Promise.all([schemaKeys("user"), schemaKeys("profile")]);
  check(all.size > 0 && profile.size > 0, "Unable to read the local settings schema.");
  const extensions = basename(context.extensionPath)
    .toLowerCase()
    .startsWith(extensionId + "-")
    ? dirname(context.extensionPath)
    : context.extensionMode === vscode.ExtensionMode.Test ||
        (context.extensionMode === vscode.ExtensionMode.Development &&
          resolve(user, "..", "..") ===
            resolve(context.extensionPath, ".vscode-test", "development"))
      ? resolve(user, "..", "..", "extensions")
      : undefined;
  const same = (a: string, b: string) =>
    process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  function draft(path: string) {
    return vscode.workspace.textDocuments.find(
      (d) =>
        d.isDirty &&
        !d.uri.authority &&
        ["file", "vscode-userdata", "untitled"].includes(d.uri.scheme) &&
        same(d.uri.fsPath, path),
    );
  }
  return {
    user,
    storage,
    extensions,
    application: [...all].filter((k) => !profile.has(k)),
    builtin: await builtinIds(vscode.env.appRoot),
    probe: extensions
      ? (signal) => desktopProbe(extensions, vscode.env.appRoot, process.execPath, signal)
      : undefined,
    run: extensions
      ? desktopRunner(user, extensions, vscode.env.appRoot, process.execPath)
      : undefined,
    buffer: (path) => draft(path)?.getText(),
    dirty: (path) => !!draft(path),
  };
}

const interaction: Interaction = {
  async confirm(title, detail, label = "Confirm") {
    return (
      (await vscode.window.showWarningMessage(title, { modal: true, detail }, label)) === label
    );
  },
  async open(path, exists) {
    const uri = vscode.Uri.file(path);
    const doc = await vscode.workspace.openTextDocument(
      exists ? uri : uri.with({ scheme: "untitled" }),
    );
    await vscode.window.showTextDocument(doc, { preview: false });
  },
};

function html(webview: vscode.Webview, root: vscode.Uri) {
  const nonce = randomBytes(24).toString("base64");
  const asset = (...path: string[]) =>
    webview.asWebviewUri(vscode.Uri.joinPath(root, ...path)).toString();
  return (
    '<!doctype html><html lang="en"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src ' +
    webview.cspSource +
    "; font-src " +
    webview.cspSource +
    "; img-src data: " +
    webview.cspSource +
    "; script-src 'nonce-" +
    nonce +
    "';\">" +
    '<link rel="stylesheet" href="' +
    asset("media", "panel.css") +
    '"></head><body>' +
    '<div id="app">Reading local profiles…</div><script nonce="' +
    nonce +
    '" type="module" src="' +
    asset("dist", "ui", "panel.js") +
    '"></script></body></html>'
  );
}

// These actions leave the current session and webview DOM intact, even if a
// native editor takes focus. Never execute a command or URI from the message.
export async function inspect(message: Record<string, unknown>, session: Session) {
  if (message.action === "validate")
    return vscode.commands.executeCommand("profileCombination.validate");
  if (message.action === "guide")
    return vscode.commands.executeCommand("profileCombination.showCliGuide");
  if (message.action === "json") return session.handle(message, interaction);
  const { id } = message;
  check(message.action === "extension" && isExtension(id), "Invalid extension ID.");
  try {
    await vscode.commands.executeCommand("extension.open", id);
  } catch {
    const action = "Open Marketplace";
    if (
      (await vscode.window.showWarningMessage("VS Code could not open " + id + ".", action)) ===
      action
    ) {
      const url = "https://marketplace.visualstudio.com/items?itemName=" + encodeURIComponent(id);
      check(
        await vscode.env.openExternal(vscode.Uri.parse(url)),
        "Could not open the Marketplace.",
      );
    }
  }
}

export function activate(context: vscode.ExtensionContext) {
  let panel: vscode.WebviewPanel | undefined;
  let session: Session | undefined;
  let validation: ValidationCommand | undefined;
  let mode = "manage";
  let busy = false;
  let activity = "";
  let ready = false;
  let displayedProfile: string | undefined;
  let profileLookup = Promise.resolve<string | undefined>(undefined);
  async function updateWindowProfile() {
    const target = panel;
    if (!target || !session || !ready) return;
    const ids = session.profileIds();
    // The menu context is window-wide. Serialize lookups and publish only
    // the latest result, independently of drafts and in-flight previews.
    const lookup = profileLookup.then((previous) => windowProfile(ids, previous));
    profileLookup = lookup;
    const id = await lookup;
    if (
      panel === target &&
      target.visible &&
      profileLookup === lookup &&
      (id || displayedProfile)
    ) {
      displayedProfile = id;
      await target.webview.postMessage({ windowProfile: id ?? null });
    }
  }
  let preview: AbortController | undefined;
  function cancelPreview() {
    preview?.abort();
    preview = undefined;
  }
  async function open(view: "manage" | Direction) {
    if (panel && view === "manage") {
      if (panel.active) void updateWindowProfile();
      panel.reveal();
      return;
    }
    if (busy) {
      if (activity) void vscode.window.showInformationMessage("Profile Combination · " + activity);
      return;
    }
    busy = true;
    try {
      const env = await desktop(context);
      // Open the panel before starting any Marketplace checks, including
      // when the user chose Review after running the command directly.
      session = await Session.start(env, view === "import" ? view : undefined);
      cancelPreview();
      mode = view;
      if (panel) {
        panel.reveal();
        void updateWindowProfile();
        await panel.webview.postMessage({ ...(await session.panelMessage()), mode });
        return;
      }
      const root = context.extensionUri;
      const current = vscode.window.createWebviewPanel(
        "profileCombination",
        "Profile Combination",
        vscode.ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [
            vscode.Uri.joinPath(root, "media"),
            vscode.Uri.joinPath(root, "dist", "ui"),
          ],
        },
      );
      current.iconPath = vscode.Uri.joinPath(root, "media", "icon.png");
      panel = current;
      // A native profile switch can stop this host while its old webview
      // remains visible. Renew only the existing badge, without probing VS Code.
      const renew = setInterval(() => {
        if (current.visible && displayedProfile)
          void current.webview.postMessage({ windowProfile: displayedProfile });
      }, 2000);
      current.onDidChangeViewState(() => {
        if (current.visible) void updateWindowProfile();
      });
      current.onDidDispose(() => {
        clearInterval(renew);
        cancelPreview();
        ready = false;
        panel = undefined;
        session = undefined;
      });
      current.webview.onDidReceiveMessage(async (message: unknown) => {
        if (!session || panel !== current) return;
        if (
          object(message) &&
          ["validate", "guide", "json", "extension"].some((action) => message.action === action)
        ) {
          try {
            await inspect(message, session);
          } catch (error) {
            void vscode.window.showErrorMessage("Profile Combination · " + reason(error));
          }
          return;
        }
        if (busy) return;
        if (object(message) && message.action === "cancelPreview") {
          cancelPreview();
          return;
        }
        const refreshing =
          object(message) && (message.action === "mode" || message.action === "refresh");
        const checking = refreshing && message.mode === "apply";
        if (preview && object(message) && message.action === "apply") return;
        cancelPreview();
        const controller = checking ? new AbortController() : undefined;
        const previewId = checking ? message.previewId : undefined;
        preview = controller;
        busy = !checking;
        const active = session;
        const send = async (data: object) => {
          if (panel === current && !controller?.signal.aborted)
            await current.webview.postMessage({ ...data, previewId });
        };
        const ui: Interaction = {
          ...interaction,
          reviewSettings: (diff) =>
            panel === current ? reviewSettings(diff, current) : Promise.resolve(false),
          activity(label) {
            activity = label;
            void send({ activity });
          },
        };
        try {
          const initial = object(message) && message.action === "ready";
          if (initial) {
            ready = true;
            displayedProfile = undefined;
            void updateWindowProfile();
          } else {
            // A new Apply preview can remain provisional during Marketplace checks.
            if (checking) void updateWindowProfile();
            await active.handle(
              message,
              ui,
              controller && {
                signal: controller.signal,
                progress: (progress) => void send({ progress }),
                partial: (partial) => void send({ partial }),
              },
            );
          }
          if (controller?.signal.aborted || panel !== current) return;
          if (refreshing && (!checking || !displayedProfile)) void updateWindowProfile();
          await send({
            ...(await active.panelMessage(initial)),
            mode: initial ? mode : undefined,
          });
        } catch (error) {
          await send({
            error: reason(error),
            view: object(message) && message.action === "apply" ? active.view() : undefined,
          });
        } finally {
          if (!controller) {
            activity = "";
            busy = false;
          } else if (preview === controller) preview = undefined;
        }
      });
      current.webview.html = html(current.webview, root);
    } catch (error) {
      void vscode.window.showErrorMessage("Profile Combination: " + reason(error));
      if (context.extensionMode === vscode.ExtensionMode.Test) throw error;
    } finally {
      busy = false;
    }
  }
  async function execute(op: Direction) {
    try {
      const outcome = await operate(await desktop(context), { op });
      const label = op === "apply" ? "Apply Definitions" : "Import Current Settings";
      if (outcome.status === "conflict" || outcome.code === "importReviewRequired") await open(op);
      else if (outcome.status !== "ok") {
        const problem =
          outcome.message ??
          outcome.findings?.[0]?.message ??
          outcome.results?.find((r) => !r.ok)?.message ??
          "Review the affected profiles.";
        const details = outcome.results?.map((r) => r.name + " · " + r.message).join("\n");
        void vscode.window
          .showErrorMessage(label + " · " + (details || problem), "Review")
          .then((choice) => {
            if (choice) void open(op);
          });
      } else {
        const messages = outcome.warnings ?? [];
        const summary =
          label + " · " + (outcome.results?.length ? "Completed." : "No updates needed.");
        if (messages.length)
          void vscode.window
            .showWarningMessage([summary, ...messages].join("\n"), "Review")
            .then((choice) => {
              if (choice) void open(op);
            });
        else void vscode.window.showInformationMessage(summary);
      }
      return outcome;
    } catch (error) {
      void vscode.window.showErrorMessage("Profile Combination · " + reason(error));
      return { status: "failed", message: reason(error) };
    }
  }
  const handler: vscode.UriHandler = {
    async handleUri(uri) {
      const id = requestId(uri, vscode.env.uriScheme);
      if (!id) return;
      await handleRequest(localPaths(context).storage, id, async (command) =>
        operate(await desktop(context), command),
      );
    },
  };
  context.subscriptions.push(
    vscode.window.registerUriHandler(handler),
    vscode.workspace.registerTextDocumentContentProvider(guideScheme, {
      provideTextDocumentContent() {
        const { user, storage } = localPaths(context);
        return guide(storage, user, vscode.env.uriScheme);
      },
    }),
    vscode.commands.registerCommand("profileCombination.validate", () => {
      if (!validation) {
        validation = new ValidationCommand();
        context.subscriptions.push(validation);
      }
      return validation.run(() => desktop(context));
    }),
    vscode.commands.registerCommand("profileCombination.manage", () => open("manage")),
    vscode.commands.registerCommand("profileCombination.apply", () => execute("apply")),
    vscode.commands.registerCommand("profileCombination.import", () => execute("import")),
    vscode.commands.registerCommand("profileCombination.showCliGuide", async () => {
      const document = await vscode.workspace.openTextDocument(
        vscode.Uri.parse(guideScheme + ":/Profile-Combination-CLI.md"),
      );
      await vscode.window.showTextDocument(document, { preview: true });
    }),
    { dispose: () => panel?.dispose() },
  );
  if (context.extensionMode === vscode.ExtensionMode.Test)
    return {
      handler,
      windowProfile,
      ready: () => ready,
      reviewSettings: (diff: Parameters<typeof reviewSettings>[0]) => reviewSettings(diff, panel!),
      session: () => session,
      environment: () => desktop(context),
    };
}
