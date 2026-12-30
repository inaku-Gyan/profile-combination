import { join, relative, sep } from "node:path";
import * as vscode from "vscode";
import { registeredProfiles, type Profile } from "./profiles.js";
import { fileOf } from "./snapshot.js";

const menuKey = "profileCombination.settingsFiles";

export function pathKey(file: string) {
  return process.platform === "win32" ? file.toLowerCase() : file;
}

// Avoid touching the profile registry just because someone opened a JSON file.
export function candidate(user: string, uri: vscode.Uri) {
  if (
    uri.authority ||
    uri.query ||
    uri.fragment ||
    !["file", "vscode-userdata", "untitled"].includes(uri.scheme)
  )
    return false;
  const parts = relative(user, pathKey(uri.fsPath)).split(sep);
  return (
    parts.at(-1) === "settings.json" &&
    (parts.length === 1 ||
      (parts.length === 3 && parts[0] === "profiles" && /^[a-z0-9_-]+$/i.test(parts[1]!)))
  );
}

export function owner(profiles: Map<string, Profile>, file: string) {
  for (const p of profiles.values()) {
    if (!p.sharedSettings && pathKey(fileOf(p)) === pathKey(file)) return p.id;
  }
}

export function settingsEditors(
  context: vscode.ExtensionContext,
  paths: () => { user: string; storage: string },
  open: (id: string) => Promise<void>,
) {
  let generation = 0;
  let registry: vscode.FileSystemWatcher | undefined;
  let published: string[] = [];
  const { tabGroups } = vscode.window;
  function documents(user: string) {
    const tabs = new Set<string>();
    for (const group of tabGroups.all)
      for (const { input } of group.tabs)
        if (input instanceof vscode.TabInputText) tabs.add(input.uri.toString());
    return vscode.workspace.textDocuments.filter(
      (d) => candidate(user, d.uri) && tabs.has(d.uri.toString()),
    );
  }

  async function update() {
    const run = ++generation;
    let resources: string[] = [];
    try {
      const { user } = paths();
      const docs = documents(user);
      if (docs.length) {
        if (!registry) {
          registry = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(
              vscode.Uri.file(join(user, "globalStorage")),
              "storage.json",
            ),
          );
          registry.onDidChange(refresh);
          registry.onDidCreate(refresh);
          registry.onDidDelete(refresh);
        }
        const profiles = await registeredProfiles(user);
        resources = docs.filter((d) => owner(profiles, d.uri.fsPath)).map((d) => d.uri.toString());
      } else {
        registry?.dispose();
        registry = undefined;
      }
    } catch {
      // An unverified catalog cannot identify the file's owner.
    }
    if (
      run !== generation ||
      (published.length === resources.length && resources.every((uri, i) => uri === published[i]))
    )
      return;
    published = resources;
    await vscode.commands.executeCommand("setContext", menuKey, resources);
  }
  function refresh() {
    void update();
  }
  context.subscriptions.push(
    tabGroups.onDidChangeTabs(refresh),
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidCloseTextDocument(refresh),
    vscode.commands.registerCommand(
      "profileCombination.manageSettings",
      async (uri?: vscode.Uri) => {
        // Editor/title passes the resource of the clicked group, which can be inactive.
        const target = uri ?? vscode.window.activeTextEditor?.document.uri;
        if (!(target instanceof vscode.Uri)) return;
        try {
          const { user } = paths();
          if (
            !candidate(user, target) ||
            !documents(user).some((d) => d.uri.toString() === target.toString())
          )
            return;
          const id = owner(await registeredProfiles(user), target.fsPath);
          if (id) return open(id);
        } catch {
          // A profile may have disappeared between rendering the title and the click.
        }
        refresh();
      },
    ),
    {
      dispose: () => {
        ++generation;
        registry?.dispose();
      },
    },
  );
  refresh();
  return { resources: () => published };
}
