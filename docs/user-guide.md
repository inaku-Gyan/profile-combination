# Profile Combination user guide

[Quick start](../README.md#inherit-settings-from-default) · [Sources](#choose-a-source) · [Configuration](#configuration-reference) · [Extensions](#extension-requirements) · [Conflicts](#resolve-conflicts) · [CLI](#use-a-terminal-or-an-agent) · [Privacy](#privacy-and-settings-sync) · [Troubleshooting](#troubleshooting)

A **source** supplies settings, extension requirements or both. A **target** names its sources and decides what to keep locally. A target can supply other targets, so you can share a base across several profiles and add more specific choices at each level.

## Start with JSON

These steps also work with the [0.2.0 release](https://github.com/inaku-Gyan/profile-combination/releases/tag/v0.2.0). Its manager lists configured profiles and opens the editor directly. Starting in 1.0.0, you can add unmanaged profiles, select **Edit definition** and explore the inheritance tree in the manager.

1. Create a profile named **Work** with independent settings in the [VS Code Profiles editor](https://code.visualstudio.com/docs/configure/profiles#_create-a-profile).
2. With Work active, run **Preferences: Open User Settings (JSON)**. Merge the key below into the top-level object and save. Keep any existing settings and comments.

```json
{
  "profileCombination.sources": [{ "builtin": "default", "settings": true, "extensions": false }]
}
```

3. In a window where Profile Combination is enabled, run **Profile Combination: Manage Profiles**. If the page was already open, select **Refresh**. Work now appears as a target.
4. [Import existing content](#keep-existing-settings) if Work already has settings or extensions. Otherwise, open the **Apply definitions** tab. Review all targets and confirm the changes.
5. Inspect Work’s user settings. If Default sets `editor.fontSize` to `16`, Work now contains `"editor.fontSize": 16`. The relationship stays in `profileCombination.sources`.

**Every apply or import covers all managed targets on this desktop**, including profiles with no open window. The manager previews the operation and asks for confirmation. The corresponding Command Palette commands and terminal requests run directly when the checks pass. Choosing a profile in the manager leaves the active VS Code profile unchanged.

## Keep existing settings

Add the sources you want to follow, save the definition, then open **Import current settings** in the manager. Do this **before the first apply**. Import compares each item with what its sources supply.

| What Work has before its first import       | What happens to an item without a local rule                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| Same value or extension as the source       | Work follows the source.                                                               |
| Different value                             | Work keeps its value in `settings.override`.                                           |
| A setting or extension only Work has        | Work records it in `settings.override` or `extensions.install`.                        |
| Nothing yet, but a source supplies the item | The next apply can bring it in. A missing extension is listed for manual installation. |

Import saves the definition and comparison data while leaving ordinary settings and installed extensions in place. Preview **Apply definitions** separately to pick up upstream changes and pass your edits to descendants.

For example, suppose Default uses a font size of `16` and Work already uses `18`. Import preserves `18` as an override. To follow Default later, remove `editor.fontSize` from Work’s `override` and apply. If you want to keep `18` even when Default also uses `18`, declare that override explicitly.

## Choose a source

| Profile        | How to use it                                                                                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Default**    | Reference it explicitly using `"builtin": "default"`. The extension reads its current settings and installed extensions. It needs no root flag or ID.                              |
| **Root**       | Select **Use as a root** on an unmanaged profile, or set `profileCombination.root` to `true`. Edit its ordinary settings and extensions directly. Apply to update its descendants. |
| **Target**     | Add one or more sources, or set `profileCombination.sources` to `[]` to manage it independently. Other targets can inherit from it.                                                |
| **Rules only** | An ID or ignore list alone leaves a profile outside target writes. Declare a root or target before using it as a source.                                                           |
| **Unmanaged**  | Browsing leaves the profile outside validation, apply and import. Choose a role and save to start managing it.                                                                     |

**Default is optional.** A target with independent settings only inherits Default’s ordinary settings through a source relationship. A copy made when creating a profile is a one-time snapshot. [VS Code’s own sharing options](https://code.visualstudio.com/docs/configure/profiles#_apply-a-setting-to-all-profiles) and Profile Combination’s global rules work even without a source relationship.

If a profile shares Default’s entire settings file, switch it to independent settings in VS Code before making it a target. A target sharing only Default’s extensions can still manage settings. The shared extension list stays read-only.

### Names, IDs and order

Each entry in `profileCombination.sources` needs **one** reference and **both** boolean switches, `settings` and `extensions`. Turn on at least one. Clearing `extensions` skips extension requirements from that source. Work’s own installed extensions still participate in import.

| Reference              | Matches                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `"builtin": "default"` | The built-in Default profile.                                                                                     |
| `"profile": "Python"`  | The exact, case-sensitive name of an ordinary profile. The name `Default` is reserved.                            |
| `"id": "base"`         | The unique `profileCombination.id` declared by an ordinary profile. The reference survives a display name change. |

List a source only once per target. Use distinct names even with IDs. If a source was deleted and recreated, verify its identity before using **Review binding**. A missing ID never falls back to a display name.

In **Edit definition → Sources**, use the arrows to reorder sources. Later explicit values win, then the target’s local choices take priority. A shared ancestor contributes once per resource. For example, Frontend and Backend both inherit a font size of `14` from Base. Frontend sets `16` and Backend keeps following Base. A target that lists Frontend then Backend gets `16`.

**Manage Profiles** opens on **Inheritance tree** with **All** selected. If the manager is already open, the command brings it back with your current view and edits intact. Close the tab and reopen it to start on the full tree again.

Filter by **Settings** or **Extensions** to trace the saved relationships. The numbers show each target’s source order. Select a node to open its details. When you return to **Inheritance tree**, the node you visited is highlighted. If you change an icon or edit JSON outside the manager, select **Refresh**.

### Change a role or remove a source

Removing a source can leave a target without a previously inherited item. Preview apply to check what would disappear. Removing the last source leaves a target with no parents.

To turn a target into a root, clear its sources, overrides, install requirements and removal rules. Keep any ID and ignore lists. Enable **Read-only root** and save. The next apply clears the old comparison data and keeps the current settings and installed extensions. If you later switch back to a target, import any existing content before applying.

## Configuration reference

Edit the profile’s **user** `settings.json`. Keep `profileCombination.*` keys at the top level. Workspace, folder and remote settings do not define inheritance.

| Key                                    | Where it belongs           | Purpose                                                                                    |
| -------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------ |
| `profileCombination.root`              | Ordinary profile           | Use current settings and installations as a read-only source.                              |
| `profileCombination.id`                | Ordinary profile           | Give other profiles a stable reference.                                                    |
| `profileCombination.sources`           | Target                     | List sources in order and choose resources for each.                                       |
| `profileCombination.settings`          | Target                     | Set `override`, `ignore` and `remove` for settings.                                        |
| `profileCombination.extensions`        | Target                     | Set `install`, `ignore` and `remove` for extension IDs.                                    |
| `profileCombination.global.settings`   | Default                    | Set `ignore` and `mergeRules` across profiles.                                             |
| `profileCombination.global.extensions` | Default                    | Set `ignore` across profiles.                                                              |
| `profileCombination.state`             | Generated by the extension | Compare the last accepted state with local and upstream edits. Leave this field untouched. |

Roots and Default can also use `ignore` in their own settings and extensions rules. Profiles sharing a resource with Default use Default’s ignore list for that resource.

### Keep, ignore or remove

Suppose you want a dedicated **Base** instead of using Default. In Base’s user settings, add a root with a custom ID.

```json
{
  "profileCombination.root": true,
  "profileCombination.id": "base",
  "editor.fontSize": 16
}
```

In Work, use the ID to inherit settings and extension requirements. This example keeps a two-space tab size, leaves the minimap alone and prevents Work from inheriting `editor.formatOnSave` in the Python language block.

```json
{
  "profileCombination.sources": [{ "id": "base", "settings": true, "extensions": true }],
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

| Intent                           | Rule                    | Effect after apply                                                                                               |
| -------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Keep my own value or requirement | `override` or `install` | The local choice survives a source change or removal.                                                            |
| Leave this item alone            | `ignore`                | Keep its current value, installation or absence. Skip tracking it and contributing a local value to descendants. |
| Keep this item absent            | `remove`                | Remove the item from the target and block inheritance until the rule is cleared.                                 |

Removing a local declaration lets the source supply the item again. Deleting an ordinary setting in VS Code and importing that edit has a different effect. If a source still provides the setting, import records a removal to keep it absent. The same applies to uninstalling a previously tracked extension.

An ignored item can still reach a descendant from an earlier ancestor. A removal blocks earlier sources. Only a later explicit value or requirement can bring the item back.

Keep the three choices disjoint, including parent and child paths. A global ignore also conflicts with a local override, install or removal. If the last sync recorded an item as ignored and you clear the rule, the next operation treats that item as new.

### Merge rules

Write global rules in **Default’s user settings**. Local ignore lists add to the global lists. In this example, file associations move together, while the fields of the `Dev Bash` terminal profile merge independently.

```json
{
  "profileCombination.global.settings": {
    "ignore": ["editor.minimap.enabled"],
    "mergeRules": {
      "files.associations": "replace",
      "terminal.integrated.profiles.linux": {
        "strategy": "shallow",
        "children": { "Dev Bash": "deep" }
      }
    }
  },
  "profileCombination.global.extensions": { "ignore": ["example.scratch"] }
}
```

| Strategy  | Unit of change        | Built-in defaults                                                                                                                                       |
| --------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `replace` | Whole value           | Most settings. Arrays, scalars and `null` always replace the whole value.                                                                               |
| `shallow` | Each direct child key | `files.exclude`, `files.associations`, `files.watcherExclude`, `search.exclude`, editor and notebook code actions on save, and named terminal profiles. |
| `deep`    | Nested object keys    | `workbench.colorCustomizations`.                                                                                                                        |

A plain setting name matches only the top level. For nested items, use an array of literal keys. In `["files.exclude", "**/*.js"]` both dots and the glob are part of the keys. In `["[python]", "editor.wordWrap"]` the first key selects that language block. Combined language blocks such as `[typescript][javascript]` keep their original spelling.

Ignore a child only when the merge rules allow it to change independently. If a source replaces its parent with an array or `null`, the preview blocks any choice that would erase the ignored value.

## Extension requirements

Profiles inherit extension IDs. Installed but disabled extensions count as present. VS Code manages version, release channel and enablement. Keybindings, snippets, tasks and extension data stay outside inheritance.

- **Missing** lists requirements to install manually. Select an extension to open its details in VS Code. If that fails, choose **Open Marketplace**. Check the active window’s profile and the installation location before installing. Selecting Work in the manager does not switch the window to Work.
- **Owned** extensions are personal to the target. List an ID in `extensions.install` to keep it even when a source drops it. The extension never installs a missing requirement automatically.
- **Inherited** extensions can be uninstalled during apply if their last source disappears. Removing a personal extension requires an explicit `remove` rule. Unverified dependencies, retained extension pack members and protected extensions can block removal.
- **Provided globally** covers extensions that VS Code [applies to all profiles](https://code.visualstudio.com/docs/configure/profiles#_apply-an-extension-to-all-profiles). A local `remove` rule for such an ID is invalid. Clear the rule or turn off sharing in VS Code. A previous personal requirement remains available if sharing ends.

Use the manager’s filter to search by name or full extension ID. Names and icons come from local manifests when available. The list works offline. Check **Ignored locally** for installed extensions excluded from inheritance.

## Resolve conflicts

Suppose Work inherited `editor.fontSize` at `14`. Default now supplies `16`, and you edited Work’s ordinary font size to `18`. Neither change has been applied or imported. The normal commands stop before writing. In **Manage Profiles**, open the tab for the operation you intended and inspect the conflicting row.

| Choice                         | Effect in this example                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| **Inherit**                    | Follow Default at `16`. Clear any local override or removal.                                                     |
| **Keep current as override**   | Keep `18` in Work’s definition, even after Default changes again.                                                |
| **Use definition**             | Keep the saved declaration. For example, an existing override of `20` would win over both values.                |
| **Remove & block inheritance** | Remove the user setting on apply and block future inheritance. VS Code may still get a value from another scope. |
| **Ignore**                     | Leave `18` in place and stop tracking Work’s value.                                                              |

Resolve the upstream profile first. The preview updates affected descendants. Check the final values and proposed uninstalls, then confirm. When importing, the preview shows what a **subsequent apply** would do. Canceling a preview leaves files unchanged.

**Force affects every managed target.** Forced apply replaces unimported edits with the resolved definitions. Forced import treats the current contents as authoritative. If another target still has the old inherited `14`, forced import can pin it to `14` as a local override. Force still respects identity, sharing, ignore and uninstall safeguards. There is no automatic rollback.

## Use a terminal or an agent

Run **Profile Combination: Show CLI Guide**. The read-only Markdown includes local file paths and scripts for PowerShell, macOS, Linux and WSL. Copy the script for your platform and try `{"op":"validate"}` first. No separate CLI installation is required.

The script writes a request to a new directory, passes its random ID to VS Code with `code --open-url` and reads `response.json`. The link may open or focus VS Code. Trust it only if you control the installation. If the script times out, check the printed directory before retrying. A successful launcher exit does not prove the operation finished.

| Request             | Check in the response                                                   |
| ------------------- | ----------------------------------------------------------------------- |
| `{"op":"validate"}` | Read `findings` even when `status` is `ok`. They may include warnings.  |
| `{"op":"apply"}`    | Check `results`, `warnings` and `missing` for manual installations.     |
| `{"op":"import"}`   | Check `results` and `warnings`. Apply separately to update descendants. |

Only apply and import accept `"force": true`. If either reports a conflict, review `conflicts` and correct the files or use the manager. Never automatically retry a write with an unknown outcome.

**Remote windows still manage the local desktop.** A Windows client connected to WSL manages Windows profiles and extensions. Use the WSL script to reach that Windows client. For SSH and containers, run the script from a local desktop terminal. Server installations stay untouched.

## Privacy and Settings Sync

The generated `profileCombination.state` is a comparison baseline. It uses compression and Base64 encoding, which provide **no encryption**. It may contain readable setting values you used previously. Keep definitions and state private when sharing files, screenshots or agent context. The generated CLI guide also contains local paths.

VS Code [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync) can transfer definitions and state. Excluding an ordinary setting from account sync can still leave a copy in `profileCombination.settings` or `profileCombination.state`. Use `settingsSync.ignoredSettings` to exclude entire fields as needed. Profile Combination’s `ignore` rules only govern inheritance. Source identity bindings stay on this device.

On a new device, verify local installations before importing. Settings can arrive before the matching extensions. A warning about [the 100 KB settings limit](https://code.visualstudio.com/docs/configure/settings-sync#_resolve-data-limits) means the file may be too large for account sync. You can still use it locally.

## Troubleshooting

Run **Profile Combination: Validate Configuration**. Select an issue in **Problems** to open its location, or open **Output → Profile Combination** for the report. Validation reads unsaved settings visible in the current window. Save manager drafts first if you want them checked. VS Code handles ordinary setting names and value types.

| Symptom                                   | What to check                                                                                                                                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A profile is missing from the source list | Declare it as a root or target. Check its exact name, unique ID and any **Check** indicator. Default uses `builtin`.                                                  |
| A source was recreated                    | Confirm that the new profile is the one you intend. Use **Review binding** on the target to accept the current direct sources.                                        |
| Changes do not appear                     | Save the file, refresh the manager and check the resource switches. Import changes made directly to a target before applying to its descendants.                      |
| Validation reports a blocker              | Save pending user settings edits. Validation checks readiness to apply. If a local edit is intentional, preview import or [resolve the conflict](#resolve-conflicts). |
| A different branch prevents writing       | Fix all configuration errors in managed profiles. Check for duplicate sources, loops and overlapping rules. Refresh before trying again.                              |
| A write stopped partway through           | Inspect completed, failed and skipped steps. Earlier changes remain. Check actual settings and installations before retrying.                                         |
| VS Code data is unavailable               | Use a desktop window and check the local installation. The extension needs to recognize the desktop profile directory and, for removals, the local VS Code CLI.       |

[Report a problem](https://github.com/inaku-Gyan/profile-combination/issues) with your OS, VS Code version, extension version and steps to reproduce. Use fictional names and values. Omit state and private paths.

## Upgrade an older configuration

The current format uses **version 3 comparison state**. If validation accepts your state, keep it. Upgrading from 0.2.0 to 1.0.0 does not require a reset.

If you are migrating from the 0.1.0 format, **back up each profile’s user settings and extension list first**. There is no automatic conversion. Force cannot bypass an unsupported or damaged state.

1. In your backup, identify which profiles supplied settings and which local values and extensions should remain fixed.
2. In each active file, move the `settings` and `extensions` lists from the old `profileCombination.exclude` object into the `remove` lists of `profileCombination.settings` and `profileCombination.extensions` respectively. In Default, move `profileCombination.mergeRules` into `profileCombination.global.settings` as `mergeRules`. Remove the obsolete keys.
3. Remove only the incompatible old `profileCombination.state` after backing it up. Declare roots and target sources explicitly. Recreate any local overrides and extension requirements that must stay fixed even if they match a source.
4. Validate, preview import for the existing profiles, then preview apply. Check the whole batch before each confirmation. Leave the newly generated state untouched.
