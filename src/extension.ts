import { randomBytes } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import * as vscode from "vscode";
import { check, extensionId, isExtension, object, reason } from "./config.js";
import { ValidationCommand } from "./diagnostics.js";
import { builtinIds, desktopProbe } from "./marketplace.js";
import { desktopRunner } from "./extensions.js";
import { reviewSettings } from "./settingsDiff.js";
import { settingsEditors } from "./settingsEditor.js";
import { ReferenceEditor } from "./referenceEditor.js";
import { windowProfile } from "./windowProfile.js";
import { Session, type Interaction } from "./session.js";
import type { Environment } from "./snapshot.js";

async function schemaKeys(name: "default" | "profile") {
  const uri = vscode.Uri.parse("vscode://schemas/settings/" + name);
  const value: unknown = JSON.parse(
    Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(),
  );
  check(object(value) && object(value.properties), "Missing " + name + " settings schema.");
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

async function applicationSettings() {
  // Remote windows omit application-machine keys from "user". "default"
  // includes every registered scope, regardless of the current connection.
  for (let attempt = 0; ; attempt++) {
    try {
      const [all, profile] = await Promise.all([schemaKeys("default"), schemaKeys("profile")]);
      check(
        profile.size > 0 && all.size > profile.size && [...profile].every((key) => all.has(key)),
        "The VS Code settings schemas are incomplete or inconsistent.",
      );
      return [...all].filter((key) => !profile.has(key));
    } catch (error) {
      // Startup and extension registration can replace either schema mid-read.
      if (attempt === 5)
        throw new Error(
          "Cannot verify protected settings. " +
            reason(error) +
            " Refresh the manager and try again.",
        );
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }
}

async function desktop(context: vscode.ExtensionContext): Promise<Environment> {
  const { user, storage } = localPaths(context);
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
    application: await applicationSettings(),
    readApplication: applicationSettings,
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

// VS Code 1.100 can keep a closed webview's resource requests pending for 30s,
// blocking the next panel's service worker. Deliver the whole page in one message.
async function html(root: vscode.Uri) {
  const asset = async (...path: string[]) =>
    Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, ...path)));
  const [script, stylesheet, font, icon] = await Promise.all([
    asset("dist", "ui", "panel.js"),
    asset("media", "panel.css"),
    asset("dist", "ui", "codicon.ttf"),
    asset("media", "icon.png"),
  ]);
  const css = stylesheet
    .toString()
    .replaceAll("../dist/ui/codicon.ttf", "data:font/ttf;base64," + font.toString("base64"))
    .replaceAll("icon.png", "data:image/png;base64," + icon.toString("base64"));
  const nonce = randomBytes(24).toString("base64");
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; font-src data:; img-src data:; script-src 'nonce-${nonce}';">
    <style nonce="${nonce}">${css}</style>
    </head><body><div id="app">Reading local profiles…</div>
    <script nonce="${nonce}" type="module" src="data:text/javascript;base64,${script.toString("base64")}"></script>
    </body></html>`;
}

// Never execute an arbitrary command or URI from a webview message.
export async function inspect(message: Record<string, unknown>, session: Session) {
  if (message.action === "validate")
    return vscode.commands.executeCommand("profileCombination.validate");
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
  let reference: ReferenceEditor | undefined;
  async function showReference(section: unknown) {
    check(
      section === "settingsIgnore" || section === "mergeRules" || section === "ignore",
      "Unknown settings section.",
    );
    check(session?.reference, "Check Default's settings and refresh the manager.");
    reference ??= new ReferenceEditor(context);
    reference.update(session.reference);
    await reference.show(section);
  }
  let validation: ValidationCommand | undefined;
  let busy: "opening" | "initializing" | "working" | undefined;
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
  let initialSettings: string | undefined;
  async function open(settingsId?: string) {
    if (panel) {
      if (panel.active) void updateWindowProfile();
      panel.reveal();
      if (settingsId && !busy && !preview) {
        if (!ready) initialSettings = settingsId;
        else await panel.webview.postMessage({ openSettings: settingsId });
      }
      return;
    }
    if (busy) {
      if (activity) void vscode.window.showInformationMessage("Profile Combination · " + activity);
      return;
    }
    busy = "opening";
    try {
      const root = context.extensionUri;
      const [env, content] = await Promise.all([desktop(context), html(root)]);
      session = await Session.start(env);
      reference?.update(session.reference);
      session.onReferenceChange = (data) => reference?.update(data);
      cancelPreview();
      const current = vscode.window.createWebviewPanel(
        "profileCombination",
        "Profile Combination",
        vscode.ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [],
        },
      );
      current.iconPath = vscode.Uri.joinPath(root, "media", "icon.png");
      panel = current;
      initialSettings = settingsId;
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
        // The first view belongs to this panel. A confirmed write still owns the lock.
        if (busy === "initializing") busy = undefined;
        ready = false;
        displayedProfile = undefined;
        panel = undefined;
        if (session) delete session.onReferenceChange;
        session = undefined;
      });
      current.webview.onDidReceiveMessage(async (message: unknown) => {
        if (!session || panel !== current) return;
        if (
          object(message) &&
          ["validate", "json", "extension", "settingsReference"].some(
            (action) => message.action === action,
          )
        ) {
          try {
            if (message.action === "settingsReference") await showReference(message.id);
            else await inspect(message, session);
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
          object(message) && (message.action === "preview" || message.action === "refresh");
        const checking = refreshing && message.action === "preview";
        if (preview && object(message) && message.action === "apply") return;
        cancelPreview();
        const controller = checking ? new AbortController() : undefined;
        const previewId = checking ? message.previewId : undefined;
        preview = controller;
        const initial = object(message) && message.action === "ready";
        busy = initial ? "initializing" : checking ? undefined : "working";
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
          if (initial) {
            ready = true;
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
            mode: initial ? "manage" : undefined,
            openSettings: initial ? initialSettings : undefined,
          });
        } catch (error) {
          await send({
            error: reason(error),
            view: !checking ? active.view() : undefined,
          });
        } finally {
          if (controller) {
            if (preview === controller) preview = undefined;
          } else if (!initial || panel === current) {
            activity = "";
            busy = undefined;
          }
        }
      });
      current.webview.html = content;
    } catch (error) {
      void vscode.window.showErrorMessage("Profile Combination: " + reason(error));
      if (context.extensionMode === vscode.ExtensionMode.Test) throw error;
    } finally {
      busy = undefined;
    }
  }
  context.subscriptions.push(
    vscode.commands.registerCommand("profileCombination.validate", async () => {
      if (!validation) {
        validation = new ValidationCommand();
        context.subscriptions.push(validation);
      }
      let application: string[] | undefined;
      const result = await validation.run(async () => {
        const env = await desktop(context);
        application = env.application;
        return env;
      });
      if (result) await editors.validate(application);
      const active = session;
      const current = panel;
      if (active && current && application && result) {
        const message = await active.afterValidation(
          () => session === active && panel === current && ready && !busy && !preview,
          application,
        );
        if (message) await current.webview.postMessage({ ...message, validated: true });
      }
      return result;
    }),
    vscode.commands.registerCommand("profileCombination.manage", () => open()),
    { dispose: () => panel?.dispose() },
  );
  const editors = settingsEditors(context, () => localPaths(context), open, applicationSettings);
  if (context.extensionMode === vscode.ExtensionMode.Test)
    return {
      settingsFiles: editors.resources,
      windowProfile,
      ready: () => ready,
      reviewSettings: (diff: Parameters<typeof reviewSettings>[0]) => reviewSettings(diff, panel!),
      session: () => session,
      showReference,
      environment: () => desktop(context),
    };
}
