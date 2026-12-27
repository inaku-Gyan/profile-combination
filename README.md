# Profile Combination

Use one VS Code profile for common settings, another for language tools, and a third for your daily work. **Work** can follow **Base** for font size, require the extensions from **Python**, and keep its own indentation.

You choose when changes travel. **Apply Definitions** updates all managed targets on this desktop. **Import Current Settings** records local changes in their definitions. Both commands can run from VS Code or [a terminal](#use-a-terminal-or-an-agent).

[Install from the Marketplace](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination) · [Download a VSIX](https://github.com/inaku-Gyan/profile-combination/releases/latest) · [Build from source](CONTRIBUTING.md#development)

Requires desktop VS Code 1.100 or later. For a downloaded VSIX, run **Extensions: Install from VSIX...** in the Command Palette.

> **Upgrading from an older build?** This version has a new definition and state format. [Check your files before switching](#switch-from-an-older-build). There is no automatic migration or undo.

## Try it with two profiles

1. Create **Base** and **Work** in the VS Code Profiles editor. Give each its own settings. For this example start with an empty Work profile.
2. In Base, run **Preferences: Open User Settings (JSON)**. Add these keys to the existing object and save.

```json
{
  "profileCombination.root": true,
  "profileCombination.id": "base",
  "editor.fontSize": 16
}
```

3. In Work, open the same user settings command. Add the following definition and save.

```json
{
  "profileCombination.sources": [{ "id": "base", "settings": true, "extensions": false }],
  "profileCombination.settings": {
    "override": { "editor.tabSize": 2 },
    "ignore": ["editor.minimap.enabled"]
  }
}
```

4. From a window where the extension is enabled, run **Profile Combination: Validate Configuration**, then **Profile Combination: Apply Definitions**. Work now has `"editor.fontSize": 16` and `"editor.tabSize": 2` in its regular settings. Toggle the minimap freely. It stays local.
5. Change the font size in Base to `18`. Run **Apply Definitions** again. Work follows Base to `18` and keeps its two-space tabs.

**Already using Work?** Add its sources first and run **Import Current Settings** before applying. For previously undeclared items, matching settings and installed extensions follow their sources. Different or local-only values become personal requirements. Items present only upstream remain available for the next apply. Review any conflicts before proceeding.

## Pick the direction

| What changed                                                                                                        | What to run                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| You edited a root's settings or installed extensions, or changed a target's definition                              | **Apply Definitions** recalculates managed targets in inheritance order.                                             |
| You edited a target's ordinary settings, including through the Settings editor, or changed its installed extensions | **Import Current Settings** captures those changes. Run **Apply Definitions** separately to pass them downstream.    |
| You want to check files without changing anything                                                                   | **Validate Configuration** reports issues in Problems and the Profile Combination output channel.                    |
| You want a preview or want to change a relationship visually                                                        | **Manage Profiles** opens the editor. Add a profile to management, edit a definition or review the inheritance tree. |

**Both write commands cover every managed target, including closed profiles.** They run immediately when the inputs are valid and unambiguous. Saving a file, switching profiles and opening a window never trigger an update. To review first, open **Manage Profiles** and use its preview tabs. Canceling a preview leaves files alone. Saving configuration changes only the definition.

## Explore and edit profiles

Run **Profile Combination: Manage Profiles**. The sidebar lists persistent profiles on this desktop. **Default** is a read-only source. **Managed** includes roots, targets and profiles with rules or configuration issues. **Unmanaged** profiles stay outside validation, apply and import while you browse.

The sidebar and inheritance tree show the icon you chose in the VS Code Profiles editor. Select **Refresh** after changing an icon. Default and profiles with missing or unrecognized icons show a gear. The manager uses built-in Codicons, so shapes may differ from a custom product icon theme.

1. Select an unmanaged profile. Choose **Use as a root** to share its current settings and installed extensions, or **Use as a target** to start with an empty source list. **Save definition** keeps existing settings and installations intact. A profile sharing Default's settings needs its own settings first.
2. For a target, select **Edit definition** to add and reorder sources, choose resources and edit local rules. Use **Open JSON** for direct edits. After saving changes outside the manager, select **Refresh**. For a target with existing content, preview **Import current settings** before the first apply.
3. Open **Inheritance tree** in the sidebar. Arrows run from sources to targets. Each number is the source's position in that target's list. Filter by **Settings** or **Extensions** to trace one resource. Select a node to open its details.

Use **Validate** to check saved definitions and any unsaved user settings visible in the current window. **CLI Guide** opens the read-only instructions. Both leave your manager draft and preview choices intact.

### What lives in settings.json

- **Profile definition** includes the editable `profileCombination.*` keys below. It describes the profile's sources and local requirements.
- **Sync state** is the generated `profileCombination.state` comparison baseline. Leave this field untouched. It lets the extension distinguish an old inherited value from a local edit.
- **Current settings** are the ordinary settings VS Code reads. Installed extensions live in VS Code's native list. Manage that list through VS Code.

A **root** provides its current settings and installed extensions directly. It needs no state or import. A root can have an ID and ignore rules. Clear sources, overrides, install requirements and removals before switching an existing target to `"profileCombination.root": true`. The next apply clears its old baseline and keeps its current content.

A **target** can be a source for other targets. Use `"profileCombination.sources": []` for a managed profile without parents. Clearing the sources of a tracked target can remove inherited content on apply. A custom ID or ignore rule alone does not opt a profile into rewriting. Ordinary profiles with no Profile Combination configuration are skipped, including during validation.

### Combine sources

Here Work gets settings from Base and extension requirements from an existing profile named Python. Declare Python as a root or a target first.

```json
{
  "profileCombination.sources": [
    { "id": "base", "settings": true, "extensions": false },
    { "profile": "Python", "settings": false, "extensions": true }
  ],
  "profileCombination.settings": {
    "override": { "editor.tabSize": 2 },
    "ignore": ["editor.minimap.enabled", ["files.exclude", "**/dist"]],
    "remove": [["[python]", "editor.formatOnSave"]]
  },
  "profileCombination.extensions": {
    "install": ["dbaeumer.vscode-eslint"],
    "ignore": ["eamodio.gitlens"],
    "remove": ["example.unused"]
  }
}
```

Specify both switches and enable at least one per source. Use exactly one reference.

| Reference              | Source                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `"id": "base"`         | An ordinary profile with the unique custom ID `"profileCombination.id": "base"`. A rename preserves the reference. |
| `"profile": "Python"`  | An exact, case-sensitive profile name. The name `Default` is reserved.                                             |
| `"builtin": "default"` | The built-in Default profile, which is always read-only to the extension.                                          |

Later explicit values take priority. A shared ancestor contributes once per resource. A later removal blocks an earlier contribution until a subsequent explicit declaration adds it back. Cycles and duplicate references are errors.

### Keep, remove or ignore an item

| Rule                                        | What it means                                                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `settings.override` or `extensions.install` | Keep a personal requirement, even if the source currently agrees. Delete the declaration to follow the source again.                             |
| `remove`                                    | Remove the item on apply and block future inheritance. A removal can also mask an earlier source downstream.                                     |
| `ignore`                                    | Leave the local value or installation alone, even when absent. Skip tracking and contributing it downstream. Other sources can still provide it. |

For example, deleting a font size from `override` lets the next apply use Base's font size. Resetting the ordinary font size in Work and **importing** it keeps the key absent. If Base still supplies it, import records a removal. If no source supplies it, import clears the local declaration.

Keep the three rules disjoint, including parent and child paths. An ignore rule takes effect on the next operation. The next successful baseline update drops that item's values and fingerprints. Clearing a recorded ignore rule makes that item eligible for first-time adoption again.

### Choose the merge depth

In Default's user settings, configure rules for all profiles. Local ignores add to the global lists.

```json
{
  "profileCombination.global.settings": {
    "ignore": ["editor.minimap.enabled"],
    "mergeRules": {
      "files.associations": "replace",
      "example.options": {
        "strategy": "deep",
        "children": { "runner": "replace", "ui.palette": "shallow" }
      }
    }
  },
  "profileCombination.global.extensions": { "ignore": ["example.scratch"] }
}
```

- `replace` keeps the entire value together. This is the default for most settings.
- `shallow` merges direct children. File patterns, associations, save actions and named terminal profiles use this by default.
- `deep` merges nested objects recursively. Workbench colors use this by default.

Scalars, arrays and `null` stay whole. Use literal keys, including dots. The path `["[python]", "editor.wordWrap"]` matches only the Python block. Combined language blocks keep their exact spelling. Ignore a child only if its merge rule makes it independent. A replacement that would erase an ignored child is blocked.

## Resolve conflicting edits

Suppose Base and Work both used `14`. You change Base to `16` and directly edit Work's ordinary setting to `18`. Both directions stop before writing any profile. Edit the files to agree, or use the conflict editor to follow Base, keep the current value as an override, use the definition, remove the item, or ignore it. Decide upstream items first. The preview recalculates affected descendants.

**Force affects all managed targets.** Forced apply discards unimported edits in favor of definitions. Forced import rebuilds local choices from current contents. Even a different target that still shows an old inherited `14` can acquire a fixed override of `14`. Force preserves identity, sources, ignore rules, shared resources and uninstall safeguards. The baseline cannot undo these changes.

## Extensions and local scope

Select a profile in **Manage Profiles** to see missing requirements first. Filter by display name or extension ID. Names and icons come from verified local extension manifests when available. Browsing the list makes no Marketplace requests.

Select an extension to open its details in VS Code. If the editor fails to open, you can choose **Open Marketplace**. Selecting a profile in the manager leaves the active VS Code profile unchanged. **Check the active window's profile and the installation location before installing.**

- **Install missing extensions manually.** Apply lists missing IDs by profile and continues updating settings. A requirement remains valid while the extension is absent. Installed but disabled extensions count as present. Versions and enablement stay under VS Code's control.
- **Uninstalls can run during apply.** A known inherited extension can be removed when it loses its last source. Personal copies require an explicit removal. The desktop CLI checks the target profile. Unknown dependencies, protected extensions and unapproved extension pack removals block execution.
- **Extensions applied to all profiles** appear once in the preview. VS Code manages them globally. An existing personal requirement survives sharing. Remove any conflicting removal rule or disable global sharing in VS Code.
- **Only the local desktop is managed.** A Windows client connected to WSL uses Windows profiles. SSH and container windows also use the local UI host. Workspace settings, remote installations, shared settings and resources such as keybindings, snippets and tasks stay untouched. Targets require independent settings. A profile sharing Default's extensions can still manage its settings.

## Use a terminal or an agent

Run **Profile Combination: Show CLI Guide**. Copy the read-only Markdown into an agent session or use the script for PowerShell, macOS, Linux or WSL. It contains the paths for this desktop. No separate CLI or skill is required.

Edit user JSONC files directly. The script writes one small JSON request to a fresh `cli/v1/<UUID>/request.json` in local extension storage and calls `code --open-url "vscode://inaku-gyan.profile-combination/request/<UUID>"`. VS Code may open or focus a window and ask you to trust the extension link. Only trust links for an installation you control.

| Request             | Effect                                             |
| ------------------- | -------------------------------------------------- |
| `{"op":"validate"}` | Inspect configured profiles without changing them. |
| `{"op":"apply"}`    | Apply definitions across all managed targets.      |
| `{"op":"import"}`   | Import local edits across all managed targets.     |

Only apply and import accept `"force": true`. Read `response.json` in the same directory for the outcome. The launcher's exit code does not tell you whether the operation succeeded. If a request times out, check the original directory before taking any other action. Never retry an uncertain write automatically.

## Validation and troubleshooting

**Validate Configuration** checks configured profiles and Default, using unsaved user settings visible in the current window. It checks JSONC structure, control fields, rules, identity, references and state. VS Code handles ordinary setting names and types. Click a diagnostic in **Problems** to locate the field. Save or discard pending edits before applying or importing.

- **A source is unavailable.** Check its root or target declaration, name and custom ID. If you recreated a source, verify its identity in **Manage Profiles** before choosing **Review binding**.
- **A branch has an error.** Correct it and rerun validation. Any configured branch with an error blocks the entire write. If files change during review, refresh the preview.
- **An operation stopped partway through.** Check the completed, failed and skipped steps. Completed changes remain. Inspect the actual files and installations before trying again.
- **A local directory is unavailable.** Profile discovery depends on the desktop VS Code directory layout. [Report a problem](https://github.com/inaku-Gyan/profile-combination/issues) with your OS, VS Code version and a sanitized example. Omit private values and state.

## Privacy and sync

The baseline uses compressed Base64 and can contain readable settings previously used by the target. Treat your definitions and state as private. Both may travel through [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync), even if an individual setting copied into them is excluded from sync. Use `settingsSync.ignoredSettings` to exclude entire Profile Combination fields as needed. Profile identity bindings stay local.

Check extension installations on a new device before importing. Its baseline may arrive before the corresponding extensions. A settings file over 100 KB triggers a warning about account sync. You can still use it locally.

## Switch from an older build

This build accepts only version 3 comparison state. **Back up your user settings and extension lists before changing formats.** Older states and obsolete control keys fail validation, including with force.

To start fresh after making a backup, remove the obsolete state field and obsolete control keys. Declare roots and sources using the examples above. Recreate any personal overrides and requirements you want to keep even when they match a source. Validate, import existing contents, review the results, then apply. Leave the newly generated state untouched.
