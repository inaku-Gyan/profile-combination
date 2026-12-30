# Profile Combination user guide

[Quick start](../README.md#inherit-settings-from-default) · [Sources](#choose-a-source) · [Configuration](#configuration-reference) · [Extensions](#extension-requirements) · [Conflicts](#resolve-conflicts) · [CLI](#use-a-terminal-or-an-agent) · [Privacy](#privacy-and-settings-sync) · [Troubleshooting](#troubleshooting)

A **source** supplies settings, extension requirements or both. A **target** names its sources and decides what to keep locally. A target can supply other targets, so you can share a base across several profiles and add more specific choices at each level.

## Start with JSON

**Apply replaces local edits within each managed resource.** Back up existing profiles and [check the state format](#upgrade-an-older-configuration) before you begin. To keep a populated profile’s current settings or tools, [import them](#keep-existing-settings) before applying.

1. Create a profile named **Work** with independent settings in the [VS Code Profiles editor](https://code.visualstudio.com/docs/configure/profiles#_create-a-profile).
2. With Work active, run **Preferences: Open User Settings (JSON)**. Merge the key below into the top-level object and save. Keep any existing settings and comments.

```json
{
  "profileCombination.sources": [{ "builtin": "default", "settings": true, "extensions": false }]
}
```

3. In a window where Profile Combination is enabled, run **Profile Combination: Manage Profiles**. If the page was already open, select **Refresh**. Work now appears as a target.
4. [Import existing content](#keep-existing-settings) if Work has settings you want to keep. This example leaves its extensions alone. Open the **Apply definitions** tab. Review all targets and confirm the changes.
5. Inspect Work’s user settings. If Default sets `editor.fontSize` to `16`, Work now contains `"editor.fontSize": 16`. The relationship stays in `profileCombination.sources`.

The top-level **Apply definitions** and **Import current settings** tabs preview every managed target on this desktop, including closed profiles. The corresponding Command Palette and terminal commands run directly when checks pass. [Importing with older sync state](#upgrade-an-older-configuration) requires a review in the manager.

Use **×** at the right of a notification to dismiss it. If you dismiss progress, the operation continues and its final results still appear. You can dismiss each result separately.

## Start managing a profile

In **Profile Combination: Manage Profiles**, select a profile under **Unmanaged**. Choose a role and click **Start managing**.

- **Use as a root** writes only `"profileCombination.root": true`. Other profiles can use this profile’s current settings and extensions as a source.
- **Use as a target** writes only `"profileCombination.sources": []`. Both resources stay outside sync until you [enable them](#choose-what-to-manage).

![Work under Unmanaged with Use as a target selected and the Start managing and Cancel buttons.](images/start-managing.png)

Add a custom ID or sources later in **Metadata**. Starting management leaves your settings and installed extensions in place and creates no local rules or sync state. To keep existing content when you enable a resource, [import it before applying](#keep-existing-settings).

## Stop managing a profile

Open the profile’s **Metadata** tab, scroll to **Stop managing this profile** and click **Stop managing…**. Review the warning and click **Stop managing** to confirm. **Cancel** or **Esc** closes the warning without saving. After confirmation, the same profile stays open under **Unmanaged**.

![Work’s confirmation explains what will be removed and what will stay.](images/stop-managing.png)

**This cannot be undone.** The manager removes every top-level `profileCombination.*` field from this profile’s user settings, including rules, sync state, unknown fields and variants with different capitalization. It also clears this profile’s local source bindings. The VS Code profile, current settings (including previously applied values), comments, nested keys and installed extensions stay in place. Other profiles are unchanged.

If **Stop managing…** is unavailable, check the message beside it.

- Save or discard edits on each listed tab and resolve pending edits in the settings file.
- If [other profiles use this one as a source](images/source-in-use.png), open each listed profile, remove that source and select **Save metadata**. Return to the original profile to try again.
- Fix malformed JSONC, duplicate keys or ambiguous profile names and IDs, then refresh. The manager must be able to verify which profiles depend on this one.

You can stop managing a root, a target or a **Rules only** profile even if its rules or sync state are invalid. If the tabs are unavailable, look at the bottom of the profile details. Default and profiles sharing Default’s entire settings file are read-only.

## Work on one profile

In **Manage Profiles**, **● Current** identifies the profile this VS Code window is using. Look for it beside the profile name in the sidebar, on its tree card and in its details. In a [narrow view](images/current-profile-narrow.png), hover over the dot for the same information. The Apply and Import sidebars show the marker only when that profile is already listed.

Selecting another profile opens its details and leaves the window’s profile unchanged. The manager checks the window identity when you open, refresh or return to it. If the identity is unavailable or the profile is outside the list, the marker stays hidden.

Switching profiles in VS Code can restart the extension host. If an old manager tab stops responding, its marker disappears after a few seconds. Copy any unsaved edits from that tab and run **Profile Combination: Manage Profiles** again.

Use the three tabs under the selected profile’s name to edit its definition. A dot **on a tab** marks unsaved changes. Saving or discarding one tab preserves the other drafts, including incomplete JSON.

- **Metadata** controls the custom ID, root role and [ordered sources](#names-ids-and-order). Use **Save metadata** after changing a source or its resource switches.
- **Settings** contains the local overrides JSON object, ignored paths and removal rules. **Save settings** changes the definition only. Delete a local override to follow a source again.
- **Extensions** shows current requirements and actual installations together. [Edit extension rules](#edit-extension-rules) and save them separately from installing or removing tools.

Save or discard the metadata and the current tab’s edits before syncing. For example, a draft extension rule can stay open while you apply settings. Handle pending edits before refreshing or switching profiles.

### Check, apply or import settings

**Validate** in the Settings heading compares current managed values with the saved definition, including inherited values. It lists missing, extra and changed paths without writing. The **Validate** button at the top of the manager runs configuration diagnostics for the whole desktop.

![Work’s validation results compare a changed font size and two missing settings with the saved definition.](images/profile-validation.png)

| Action      | Left side of the diff                              | Right side of the diff                               |
| ----------- | -------------------------------------------------- | ---------------------------------------------------- |
| **Apply…**  | Current managed settings                           | Managed settings after applying the saved definition |
| **Import…** | Existing local `profileCombination.settings` rules | Local rules after importing this profile’s edits     |

For an import conflict, choose a resolution for each row in **Settings**, then select **Import…** again. In the read-only VS Code diff, use **Confirm Settings Changes** (the check mark) in the editor title to write. **Cancel Settings Changes** or closing the diff leaves the profile untouched. If a file or source changes during review, refresh and review again.

A settings operation checks this target, the sources that supply its settings and applicable global rules. It reads a root’s current values and an upstream target’s saved definition. It leaves unrelated branches, extensions and their comparison data alone. Missing extensions do not block settings. Only the selected profile imports local edits. Apply separately to update downstream targets.

### Edit extension rules

The status beside **Extensions** covers the whole profile. Both toolbar rows stay visible as you scroll. Use the search field and **Differences** on the right to narrow the list. In a narrow window, look for the funnel icon and the difference count.

1. Hover over an extension or a group heading to reveal its checkbox. You can also press Tab to focus a checkbox and Space to toggle it. On devices without hover, checkboxes stay visible. Selecting one extension reveals all available checkboxes across groups. A group checkbox selects or clears all matching rows in that group. A dash means some are selected. Click an extension’s name or icon to open its details.
2. Choose **Move to** on the left above the list and select **Install**, **Remove**, **Ignore** or **Clear local rules**. The menu shows how many rules each action will change. For example, if two of five selected extensions already have an explicit install rule, **Install (3)** adds the other three. Clearing a rule lets sources and actual installations determine the group again.
3. Review the draft and choose **Save rules**. Moving clears the selection and keeps your filters and reading position. Saving rules leaves installed extensions unchanged.

**Move to** includes selected rows hidden by search or **Differences**. You can search several times to build a selection. Even when all selected rows are hidden, the checkboxes stay visible and the toolbar shows the total selected and how many the filters hide. Use **×** beside the menu to clear the entire selection. Switching tabs or collapsing groups keeps it. Switching profiles, refreshing, saving or discarding extension rules clears it.

Use **Add by ID** to enter a `publisher.extension` ID, including one that is missing. This edits just that ID and keeps your selection. On a root profile you can only add or clear ignore rules.

| Group       | Meaning                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------ |
| **Inherit** | A source supplies the requirement. **Missing** marks an extension that needs installation. |
| **Install** | The profile requires this extension locally. Missing tools stay in the group.              |
| **Remove**  | A local removal blocks inheritance. **To remove** marks a copy still installed.            |
| **Ignore**  | Keep the local state, including an absent extension.                                       |
| **Extra**   | The managed installation has no remaining requirement. Applying removes it.                |

Dependencies and pack members appear with the tool that brings them in. Choosing **Install** for a dependency gives it its own requirement, even if it already appears under **Install**. **Awaiting checks** holds possible extras while a missing package could still require them. You can select these rows. The **Protected** list is read-only and includes globally provided and manually installed extensions. Clearing an inactive local rule leaves the protected installation untouched.

![Work’s Extensions tab with Python Debugger and Data Viewer checked in different groups. The toolbar shows Move to (2).](images/profile-extensions.png)

**Apply all extensions** covers the full managed extension list, including unchecked rows and those hidden by filters or collapsed groups. It runs the [installation and removal checks](#extension-requirements) and immediately installs and uninstalls tools in the selected profile when safe. There is no second prompt. Settings and other profiles stay unchanged.

## Choose what to manage

Each target manages **settings and extensions independently**. Check the resource switches on its direct sources and the fields actually present in its user JSON.

| Resource   | A source enables it with | Local fields that also enable it            |
| ---------- | ------------------------ | ------------------------------------------- |
| Settings   | `"settings": true`       | `settings.override` or `settings.remove`    |
| Extensions | `"extensions": true`     | `extensions.install` or `extensions.remove` |

A single enabled source or listed field puts the whole category under management. An ignore list, an old baseline or `"profileCombination.sources": []` alone leaves the category untouched. A target’s unmanaged content stays local and never becomes a source for its children.

**An empty declaration is different from an omitted field.** Suppose Work has three ordinary Marketplace extensions, with no extension source. Here is what Apply does with each possible `profileCombination.extensions` object.

| Declaration                     | Result                                                                     |
| ------------------------------- | -------------------------------------------------------------------------- |
| Omitted                         | Keep all three outside management.                                         |
| `{ "install": ["antfu.vite"] }` | Keep or install Vite and its requirements. Remove other managed tools.     |
| `{ "install": [] }`             | Uninstall all three.                                                       |
| `{ "remove": ["antfu.vite"] }`  | **Uninstall all three.** Nothing in the definition requires the other two. |

The same rule applies to settings. With no settings source, an empty `override` or a lone `remove` list clears all managed settings. With a source, empty personal declarations still allow inheritance. To stop managing a resource, disable it on every source and omit both local fields in the table. In the editor, clear those lists and uncheck **Keep managing … even with empty declarations**. Ignored and shared items stay protected.

## Keep existing settings

[Start managing the profile](#start-managing-a-profile) as a target.

In **Metadata**, add the sources you want to follow and save. To manage a resource without a source, select **Keep managing … even with empty declarations** on its tab and save. **Import before the first apply**, especially with an empty declaration. Applying first can clear that resource. Use **Settings → Import…** for this target’s settings or **Import current settings** to review settings and extensions across all managed targets.

| What Work has before its first import       | What happens to an item without a local rule                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Same value or extension as the source       | Work follows the source.                                                                         |
| Different value                             | Work keeps its value in `settings.override`.                                                     |
| A setting or extension only Work has        | Work records it in `settings.override` or `extensions.install`.                                  |
| Nothing yet, but a source supplies the item | Apply brings in the setting or installs the missing Marketplace requirement after safety checks. |

Import saves the definition and comparison data while leaving ordinary settings and installed extensions in place. Preview **Apply definitions** separately to pick up upstream changes and pass your edits to descendants.

For example, suppose Default uses a font size of `16` and Work already uses `18`. Import preserves `18` as an override. To follow Default later, remove `editor.fontSize` from Work’s `override` and apply. If you want to keep `18` even when Default also uses `18`, declare that override explicitly.

## Choose a source

In the target’s **Metadata** tab, click **Add source** and choose a profile. The menu closes and the new source appears at the end of the list. You can also use the arrow keys and press **Enter** to add a source or **Esc** to cancel.

![Work’s Add source menu shows Default, Firmware with its custom ID, Python as a root and Web as a target.](images/add-source.png)

Review the new row before selecting **Save metadata**. Both **Settings** and **Extensions** start checked unless the target shares Default’s extensions. In that case, only **Settings** is available. To add another source, open the menu again. It omits sources already in the list. **Add source** is disabled when no choices remain.

| Profile        | How to use it                                                                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Default**    | Reference it explicitly using `"builtin": "default"`. The extension reads its current settings and installed extensions. It needs no root flag or ID.                                     |
| **Root**       | [Start managing it as a root](#start-managing-a-profile) or set `profileCombination.root` to `true`. Edit its ordinary settings and extensions directly. Apply to update its descendants. |
| **Target**     | Add one or more sources, or set `profileCombination.sources` to `[]` to manage it independently. Other targets can inherit from it.                                                       |
| **Rules only** | An ID or ignore list alone leaves a profile outside target writes. Declare a root or target before using it as a source.                                                                  |
| **Unmanaged**  | Browsing leaves the profile outside validation, apply and import. Choose a role and click **Start managing** to add it.                                                                   |

**Default is optional.** A target with independent settings only inherits Default’s ordinary settings through a source relationship. A copy made when creating a profile is a one-time snapshot. [VS Code’s own sharing options](https://code.visualstudio.com/docs/configure/profiles#_apply-a-setting-to-all-profiles) and Profile Combination’s global rules work even without a source relationship.

If a profile shares Default’s entire settings file, switch it to independent settings in VS Code before making it a target. A target sharing only Default’s extensions can still manage settings. The shared extension list stays read-only.

### Names, IDs and order

Each entry in `profileCombination.sources` needs **one** reference and **both** boolean switches, `settings` and `extensions`. Turn on at least one. Clearing `extensions` skips extension requirements from that source. Import picks up Work’s own tools only if [extensions are managed](#choose-what-to-manage).

| Reference              | Matches                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `"builtin": "default"` | The built-in Default profile.                                                                                     |
| `"profile": "Python"`  | The exact, case-sensitive name of an ordinary profile. The name `Default` is reserved.                            |
| `"id": "base"`         | The unique `profileCombination.id` declared by an ordinary profile. The reference survives a display name change. |

List a source only once per target. Use distinct names even with IDs. If a source was deleted and recreated, verify its identity before using **Review binding**. A missing ID never falls back to a display name.

In **Metadata → Sources**, use the arrows to reorder sources, then select **Save metadata**. Later explicit values win, then the target’s local choices take priority. A shared ancestor contributes once per resource. For example, Frontend and Backend both inherit a font size of `14` from Base. Frontend sets `16` and Backend keeps following Base. A target that lists Frontend then Backend gets `16`.

**Manage Profiles** opens on **Inheritance tree** with **All** selected. If the manager is already open, the command brings it back with your current view and edits intact. Close the tab and reopen it to start on the full tree again.

Filter by **Settings** or **Extensions** to trace the saved relationships. The numbers show each target’s source order. Select a node to open its details. When you return to **Inheritance tree**, the node you visited is highlighted. If you change an icon or edit JSON outside the manager, select **Refresh**.

### Change a role or remove a source

Removing a source can leave a target without a previously inherited item. Preview apply to check what would disappear. If you remove the last source for a resource and omit its local declarations, management of that category ends and its current contents stay in place.

To turn a target into a root, clear and save its overrides, install requirements and removal rules in their respective tabs. Keep any ID and ignore lists. In **Metadata**, clear the sources, enable **Read-only root** and save. The next batch apply clears the old comparison data and keeps the current settings and installed extensions. If you later switch back to a target, import any existing content before applying.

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

**Apply Definitions** makes each managed installation list match the resolved definition. It installs missing Marketplace IDs and removes every extra managed ID, including tools you installed by hand from the Marketplace. An extension that was once in `install` can be removed when you delete that declaration. To keep a particular tool, declare its ID or use `ignore` to keep its current local state.

- **Requirements** come from enabled sources and personal `install` lists. A root supplies its actual Marketplace installations, including disabled extensions. A target supplies its definition. Existing versions, channels and enablement stay as they are. A missing tool gets a compatible stable version selected by the local VS Code CLI.
- **Dependencies** follow the extensions that require them. Removing a required dependency is a configuration error. **Extension pack members** are included by default. Use `remove` to exclude an optional member or `ignore` to leave it untouched. Once the last requirement disappears, Apply can remove the dependency or member.
- **Import** omits newly discovered dependencies and members when the local manifests prove that the main extension accounts for them. Ambiguous additions stay listed individually. Existing personal requirements keep their place.
- **Provided locally** covers VSIX, development and unknown installations. They stay local. If one matches a required Marketplace ID, it satisfies that ID here. Apply leaves the local copy in place. A separately declared Marketplace requirement still reaches descendants.
- **Provided globally** covers extensions that VS Code [applies to all profiles](https://code.visualstudio.com/docs/configure/profiles#_apply-an-extension-to-all-profiles). Clear a conflicting `remove` rule or disable sharing in VS Code. Personal requirements can take effect again when sharing ends. Built-in extensions and Profile Combination itself are protected.

Search the manager by name or ID. Select a row to open VS Code’s extension details, or choose **Open Marketplace** if the editor cannot open. Check the active profile and installation location before making a manual change. Selecting a row in the manager leaves the active window’s profile unchanged.

### What the preview checks

**Apply definitions** groups installs, uninstalls, retained items and skipped targets by profile. It shows which tool requires a dependency and warns when a category would be cleared. Check the list even on the first run. You can cancel, edit the definition or import changes before trying again.

For example, Work declares only `ms-vscode-remote.remote-ssh`. On this desktop, the compatible package also supplies two members. The preview shows all three installations and the reason for each. Other VS Code versions can select different packages.

![Work’s Apply preview shows the declared Remote SSH extension and the two members it brings in.](images/apply-extensions.png)

Changing this target to `"install": []` with no extension source produces a [warning and a list of all three removals](images/clear-extensions.png). To keep the contents untouched, omit the field and leave the category unmanaged.

### Review changes during Marketplace checks

Open **Apply definitions** in the manager to see local changes immediately. While VS Code checks missing extensions, you can jump to a target, expand its setting changes, search by extension name or ID, and open extension details. Filtering changes only what you see. Confirmation still covers all ready targets.

![Work shows a font size change and a check in progress for Remote SSH. Its installed member is waiting for dependency checks.](images/check-extensions.png)

- **Queued** extensions are waiting for a check. A spinner marks each active check. The footer counts completed checks across all targets. A shared ID is checked once per preview. New dependencies can increase the total.
- **Awaiting dependency checks** lists installed extensions that a missing package may still require. They do not count toward removals. In the example above, Work already has the SSH configuration editor. It moves to **Keep** when the Remote SSH check identifies it as a member.
- **Stop checks** keeps the preview open for reading and marks unfinished checks **Not checked**. Choose **Check again** to reread local files and restart the checks. Leaving the Apply tab or closing the manager also stops the checks. You can confirm only after the entire plan is ready.

**What gets downloaded?** To check a missing ID, the desktop VS Code CLI may download the full Marketplace package and install it in a temporary directory. The extension checks the package identity, compatibility, dependencies, pack members and installation scope. A preview leaves your profiles and installed extensions untouched. Execution rechecks the plan and may download packages again. Browsing profiles, validation and import work offline.

If a required package cannot be verified, an uninstall might remove a retained member, or a tool only installs globally, Apply skips **that entire target**, including its settings and baseline. Other targets can continue. Descendants still use the skipped target’s definition when it can be resolved. A configuration error, ambiguous identity or stale preview instead stops the batch before writing.

After writes start, an unexpected failure stops subsequent steps. Review completed, failed, skipped and unexecuted steps. Completed changes remain in place. Validate and preview again before retrying.

Keybindings, snippets, tasks, version pins, enablement and extension data stay outside inheritance.

## Resolve conflicts

Suppose Work inherited `editor.fontSize` at `14`. Default now supplies `16`, and you edited Work’s ordinary font size to `18`. Neither change has been applied or imported. **Apply** writes `16` directly. To keep `18`, open **Manage Profiles → Import current settings**. Import stops before writing if the local edit conflicts with the changed source or the saved definition. Choose how to resolve the row.

| Choice                         | Effect in this example                                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| **Inherit**                    | Follow Default at `16`. Clear any local override or removal.                                                     |
| **Keep current as override**   | Keep `18` in Work’s definition, even after Default changes again.                                                |
| **Use definition**             | Keep the saved declaration. For example, an existing override of `20` would win over both values.                |
| **Remove & block inheritance** | Remove the user setting on apply and block future inheritance. VS Code may still get a value from another scope. |
| **Ignore**                     | Leave `18` in place and stop tracking Work’s value.                                                              |

In the batch import preview, resolve the upstream profile first. The preview updates affected descendants. Check the proposed definition changes, then confirm. Preview **Apply definitions** separately to check actual installations and removals. Canceling a preview leaves files unchanged.

**Only batch import supports force. It affects every managed target.** Forced import treats the current contents as authoritative. If another target still has the old inherited `14`, forced import can pin it to `14` as a local override. Force still respects identity, sharing, ignore and uninstall safeguards. There is no automatic rollback.

## Use a terminal or an agent

Run **Profile Combination: Show CLI Guide**. The read-only Markdown includes local file paths and scripts for PowerShell, macOS, Linux and WSL. Copy the script for your platform and try `{"op":"validate"}` first. No separate CLI installation is required.

The script writes a request to a new directory, passes its random ID to VS Code with `code --open-url` and reads `response.json`. The link may open or focus VS Code. Trust it only if you control the installation. If the script times out, check the printed directory before retrying. A successful launcher exit does not prove the operation finished.

| Request                         | What to check                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{"op":"validate"}`             | Read `checked` and `findings`. The report can contain warnings even when `status` is `ok`.                                                                |
| `{"op":"apply","preview":true}` | Check `globalExtensions` once. Review each entry in `plans` for scope, setting paths, extension actions, reasons and `skips`. Save the returned `planId`. |
| `{"op":"apply","planId":"…"}`   | Replace the placeholder with the returned ID and send a fresh request. A changed plan returns `blocked` with `code: "stalePlan"`. Preview again.          |
| `{"op":"apply"}`                | Execute the current definitions directly, including removals. Check `results` and `warnings`.                                                             |
| `{"op":"import"}`               | Record local changes without installing or uninstalling. Resolve any `conflicts` in the files or manager. Only import accepts `"force": true`.            |

Each call needs a new UUID. Send `preview` and `planId` in separate calls. The preview omits raw setting values and the comparison state. A `partial` preview has skipped profiles. A `partial` execution can also mean a write failed after earlier changes succeeded. Read each result before continuing. Never automatically retry a write with an unknown outcome.

If import returns `blocked` with `code` set to `importReviewRequired`, open **Manage Profiles → Import current settings**. [Older sync state](#upgrade-an-older-configuration) cannot tell which edits were local. Even a forced terminal import requires this review.

**Remote windows still manage the local desktop.** A Windows client connected to WSL manages Windows profiles and extensions. Use the WSL script to reach that Windows client. For SSH and containers, run the desktop script from a local terminal. Server installations stay untouched.

## Privacy and Settings Sync

The generated `profileCombination.state` is a comparison baseline. It uses compression and Base64 encoding, which provide **no encryption**. It may contain readable setting values you used previously. Keep definitions and state private when sharing files, screenshots or agent context. The generated CLI guide also contains local paths.

VS Code [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync) can transfer definitions and state. Excluding an ordinary setting from account sync can still leave a copy in `profileCombination.settings` or `profileCombination.state`. Use `settingsSync.ignoredSettings` to exclude entire fields as needed. Profile Combination’s `ignore` rules only govern inheritance. Source identity bindings stay on this device.

On a new device, verify local installations before importing. Settings can arrive before the matching extensions. A warning about [the 100 KB settings limit](https://code.visualstudio.com/docs/configure/settings-sync#_resolve-data-limits) means the file may be too large for account sync. You can still use it locally.

## Troubleshooting

Run **Profile Combination: Validate Configuration**. Select an issue in **Problems** to open its location, or open **Output → Profile Combination** for the report. Validation reads unsaved settings visible in the current window. Save manager drafts first if you want them checked. VS Code handles ordinary setting names and value types.

| Symptom                                   | What to check                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A profile is missing from the source list | Declare it as a root or target. Check its exact name, unique ID and any **Check** indicator. Default uses `builtin`.                                                     |
| A source was recreated                    | Confirm that the new profile is the one you intend. Use **Review binding** on the target to accept the current direct sources.                                           |
| Changes do not appear                     | Save the file, refresh the manager and check the resource switches. Import changes made directly to a target before applying to its descendants.                         |
| Validation reports a blocker              | Save pending user settings edits. Check which operation is affected. [Resolve import conflicts](#resolve-conflicts) in the manager.                                      |
| A different branch prevents writing       | Use a profile tab to sync one resource independently. For a batch, fix configuration errors across all managed profiles and refresh.                                     |
| A write stopped partway through           | Inspect completed, failed and skipped steps. Earlier changes remain. Check actual settings and installations before retrying.                                            |
| Cannot verify dependencies                | Check the profile and version in the message. One unreadable manifest can block several removals. Repair the installation in VS Code and refresh the preview.            |
| Check failed                              | Read the reason on the extension row. Check the ID, network, desktop CLI and installation scope. Portable installations may prevent an isolated check.                   |
| Shared package differs                    | Check the package source. If you trust it, switch to the affected local profile, install it manually in VS Code and refresh the preview.                                 |
| VS Code data is unavailable               | Use a desktop window and check the local installation. The extension needs to recognize the desktop profile directory and, for extension changes, the local VS Code CLI. |

When you apply an extension to all profiles, an old entry can remain in a profile after VS Code removes its directory. If the verified global package has the same Marketplace identity, the dependency check can use that package. If both versions are present, it checks both. Leave VS Code’s installation records intact.

VS Code may reuse an extension directory across profiles. Before installing into another profile, Profile Combination checks the original package files against the isolated copy. It recognizes specific Pylance index files and a verified Python runtime. An unexpected file, a changed package file or an unrecognized runtime can still block the install.

[Report a problem](https://github.com/inaku-Gyan/profile-combination/issues) with your OS, VS Code version, extension version and steps to reproduce. Use fictional names and values. Omit state and private paths.

## Upgrade an older configuration

This build uses **v4** sync state. The published 1.0.0 release wrote **v3**. If validation reports an older version, **leave `profileCombination.state` in place**. You can still follow verified links in the inheritance tree. Back up your user settings and extension lists, then choose what to keep in **Manage Profiles**.

| What you want to keep                         | What to do                                                                                                                                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The saved definitions                         | Preview **Apply definitions**. Review settings, installations and removals across all targets. Confirm to apply the definitions and write v4 for each successful target. Skipped targets keep their old state. |
| The current settings and installed extensions | Review **Import current settings** as a [first import](#keep-existing-settings). Older data cannot identify your local edits. Check which values will become overrides before confirming.                      |
| Both, because they already agree              | On the **Inheritance tree**, choose **Rebuild** for the matching profiles. To rebuild just one, open its details and choose **Rebuild Sync State**. Check the names before confirming.                         |

The manager checks managed settings and installed extensions offline, including required dependencies and pack members. The tree shows how many older profiles match their definitions. Rebuild only replaces `profileCombination.state` for those profiles. Definitions, ordinary settings, installed extensions and local source bindings stay untouched.

![Two profiles can rebuild their sync state. Slidev needs attention because an extension is missing.](images/rebuild-state.png)

Choose **Review differences** to see which settings differ and which extensions are missing or extra. In this example, Slidev inherits `ms-vscode.remote-explorer` from Vue. Choose **Preview Apply** to review the installation, or **Preview Import** to keep local changes. A first import keeps the requirement for the missing extension. To stop inheriting it, open **Extensions**, hover over **Remote Explorer** and check its box. Choose **Move to → Remove** and select **Save rules**.

![Slidev shows the missing extension, its source and shortcuts to both previews.](images/rebuild-differences.png)

Both previews focus on the selected profile and include **all managed targets**. Review the whole batch before confirming. Opening a preview leaves your profiles unchanged.

If the manager cannot read an extension list or verify a dependency, fix the reported problem and refresh. If the state string is damaged, you can rebuild that profile individually once its managed content matches the definition. Apply and Import remain blocked while the state is damaged. For a newer state version, update Profile Combination. For an oversized state, malformed settings file or unresolved source, fix the reported problem before continuing. Run **Validate Configuration** again to check the result.
