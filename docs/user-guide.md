# Profile Combination user guide

[Quick start](../README.md#inherit-settings-from-default) · [Settings editor](#trace-settings-in-the-editor) · [Sources](#choose-a-source) · [Configuration](#configuration-reference) · [Global rules](#edit-global-rules) · [Extensions](#extension-requirements) · [Apply scope](#choose-the-apply-scope) · [Import](#keep-existing-settings) · [Privacy](#privacy-and-settings-sync) · [Troubleshooting](#troubleshooting)

A **source** supplies settings, extension requirements or both. A **target** names its sources and decides what to keep locally. A target can supply other targets, so you can share a base across several profiles and add more specific choices at each level.

## Start with JSON

**Apply replaces local edits within the selected resource.** Back up existing profiles first. [Decide which settings and tools to keep](#keep-existing-settings) before you apply.

1. Create a profile named **Work** with independent settings and extensions in the [VS Code Profiles editor](https://code.visualstudio.com/docs/configure/profiles#_create-a-profile).
2. With Work active, run **Preferences: Open User Settings (JSON)**. Merge the key below into the top-level object and save. Keep any existing settings and comments.

```json
{
  "profileCombination.sources": [{ "builtin": "default", "settings": true, "extensions": false }]
}
```

3. In a window where Profile Combination is enabled, select **Manage This Profile** at the right of the editor tabs. Work opens as a target.
4. Select **Work → Settings → Validate** to compare Work’s current settings with the definition. For an empty Work profile, choose **Apply…**. Check the native diff and use the check mark in the editor title to confirm.
5. Inspect Work’s user settings. If Default sets `editor.fontSize` to `16`, Work now contains `"editor.fontSize": 16`. The relationship stays in `profileCombination.sources`. This example leaves Work’s extensions alone.

For a profile with downstream targets, [check the scope of Apply](#choose-the-apply-scope) before confirming. The manager operates on the local desktop, even in WSL, SSH or Dev Container windows.

Use **×** at the right of a notification to dismiss it. If you dismiss progress, the operation continues and its final results still appear. You can dismiss each result separately.

## Trace settings in the editor

Open a profile’s `settings.json` with **Preferences: Open User Settings (JSON)** or **Open JSON** in the manager. **Manage This Profile** takes you to the file owner’s **Settings** tab, even when another profile is active. If the tab is unavailable, you’ll see the profile details. Save or discard manager drafts before switching profiles. During a preview or write, the button brings you back to that operation.

Hover over a setting name or value, including a setting inside `profileCombination.settings.override`. For example, suppose Work inherits from Python, which inherits a font size from Base. A hover on `editor.fontSize` shows **Work ← Python ← Base**. If Work declares its own override, that takes priority even when the values match.

| What the hover shows                               | What Apply does                                                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Inherited from a source or set by a local override | Adds a missing setting or updates a different value. Matching values stay in place.                             |
| Removed by a rule                                  | Removes the current entry. A later explicit declaration can restore it.                                         |
| Extra local setting                                | Removes the entry because no definition supplies it. [Import](#keep-existing-settings) can keep a local change. |
| Ignored, protected or outside settings management  | Leaves the entry alone.                                                                                         |
| Local source                                       | Uses the root’s or Default’s current setting to calculate downstream definitions.                               |

For merged objects, hover over the parent for a summary or a child for its own source. Arrays and objects using `replace` are compared as a whole. Language blocks retain their exact grouping. The hover explains the current profile definition. It cannot identify past edits or account for workspace settings and VS Code defaults.

**Yellow warnings** underline current keys that Apply would change or remove. Missing entries are listed at the opening brace of the nearest existing object. Check **Problems** for **Profile Combination · Settings**. These warnings do not block Apply or Import and are separate from configuration checks.

The comparison includes unsaved settings in this window, including source profiles and Default. It excludes manager drafts. Warnings update after edits and source changes, and disappear when you close the file. Run **Profile Combination: Validate Configuration** or select **Validate** at the top of the manager to refresh them immediately. If a source cannot be resolved, fix the configuration before relying on the comparison.

Unmanaged profiles have the button only. Workspace and remote settings files have neither feature. To turn off hovers and difference warnings for all profiles, set `"profileCombination.enableLanguageService": false` in Default’s user settings. The button and manual checks remain available. Turning the preference back on rechecks open settings files.

## Start managing a profile

In **Profile Combination: Manage Profiles**, select a profile under **Unmanaged**. Choose a role and click **Start managing**.

- **Use as a root** writes only `"profileCombination.root": true`. Other profiles can use this profile’s current settings and extensions as a source.
- **Use as a target** writes only `"profileCombination.sources": []`. Both resources stay outside sync until you [enable them](#choose-what-to-manage).

![Work under Unmanaged with Use as a target selected and the Start managing and Cancel buttons.](images/start-managing.png)

Add a custom ID or sources later in **Metadata**. Starting management leaves your settings and installed extensions in place. Saving definitions, switching profiles and opening the manager never trigger Apply.

### Profiles that share resources with Default

A profile using Default’s entire **Settings** or **Extensions** resource, or both, appears under **Unmanaged** with a **Shared** label. It cannot serve as a source, root or target. Its details explain which resources are shared. Profile Combination skips that profile during validation and leaves its files, bindings and installed extensions alone. A target that still references it reports an unavailable source.

![Work shares Default’s extensions. Its details explain how to give it independent resources.](images/shared-profile.png)

In VS Code’s **Profiles** editor, select the profile. Under **Contents**, change each shared resource from **Default** to the profile’s own contents. Return to the manager and select **Refresh**. Check the resulting settings and installations before adding sources or applying. VS Code may reuse files from before you turned on sharing.

An explicit source relationship with Default works with independent resources. Individual settings and extensions that VS Code applies to all profiles stay protected and do not prevent management.

## Stop managing a profile

Open the profile’s **Metadata** tab and scroll below the inheritance tree. Click **Stop managing…** on the right. Review the warning and click **Stop managing** to confirm. **Cancel** or **Esc** closes the warning without saving. After confirmation, the same profile stays open under **Unmanaged**.

![Work’s confirmation explains what will be removed and what will stay.](images/stop-managing.png)

**This cannot be undone.** The manager removes the top-level `profileCombination.*` controls, including unknown controls and spelling variants, and clears the profile’s local source bindings. It preserves the `profileCombination.enableLanguageService` preference and the legacy `profileCombination.state` field. The profile, its ordinary settings (including applied values), comments, nested keys and installed extensions stay in place. Other profiles are unchanged.

If **Stop managing…** is disabled, hover over the button to see the reasons.

- Save or discard edits on each listed tab and resolve pending edits in the settings file.
- If [another profile uses this one as a source](images/source-in-use.png), open it from the tree or sidebar, remove the source and select **Save metadata**. Repeat for each profile named in the tooltip, then return to the original profile.
- Fix malformed JSONC, duplicate keys or ambiguous profile names and IDs, then refresh. The manager must be able to verify which profiles depend on this one.

You can stop managing a root, a target or a **Rules only** profile even if its rules are invalid. If the tabs are unavailable, look at the bottom of the profile details. Default and profiles that [share resources with Default](#profiles-that-share-resources-with-default) have no **Stop managing** action.

## Work on one profile

In **Manage Profiles**, **● Current** identifies the profile this VS Code window is using. Look for it beside the profile name in the sidebar, on its tree card and in its details. In a [narrow view](images/current-profile-narrow.png), hover over the dot for the same information. A downstream preview shows the marker when its list includes the active profile.

Selecting another profile opens its details and leaves the window’s profile unchanged. The manager checks the window identity when you open, refresh or return to it. If the identity is unavailable or the profile is outside the list, the marker stays hidden.

Switching profiles in VS Code can restart the extension host. If an old manager tab stops responding, its marker disappears after a few seconds. Copy any unsaved edits from that tab and run **Profile Combination: Manage Profiles** again.

Ordinary targets have three tabs. A dot **on a tab** marks unsaved changes. Saving or discarding one tab preserves the other drafts, including incomplete JSON.

- **Metadata** controls the custom ID, root role and [ordered sources](#names-ids-and-order). Use **Save metadata** after changing a source or its resource switches, then [check the tree](#trace-inheritance-paths) below **Sources**.
- **Settings** contains a JSONC object for local overrides and two arrays for ignored paths and removal rules. **Save settings** changes the definition only. Delete a local override to follow a source again.
- **Extensions** shows current requirements and actual installations together. [Edit extension rules](#edit-extension-rules) and save them separately from installing or removing tools.

Save or discard the metadata and the current tab’s edits before syncing. For example, a draft extension rule can stay open while you apply settings. Handle pending edits before refreshing or switching profiles.

**Default** always refers to VS Code’s built-in profile. Choosing Work [for new windows](https://code.visualstudio.com/docs/configure/profiles#open-a-new-window-with-a-profile) leaves inheritance links and Default’s **Global rules** unchanged.

Default and ordinary roots supply their current eligible settings and Marketplace extensions. Use VS Code to edit their contents. The manager lets you edit **Ignore** in either resource tab and apply to downstream profiles. An ordinary root also has **Metadata**.

### Edit global rules

Select **Default → Global rules**. You can also expand **Global rules** at the bottom of **Settings** or **Extensions** to see the saved rules for that resource and choose **Edit global rules**.

![Default’s Global rules tab shows View exclusions below Ignored settings and View merge rules below Custom merge rules.](images/global-rules.png)

- **Ignored settings** keeps each profile’s own values. Enter an array of setting names or paths, such as `["editor.minimap.enabled", ["files.exclude", "**/dist"]]`.
- **Ignored extensions** keeps each profile’s installed or missing extensions as they are for the listed IDs, such as `["example.scratch"]`.
- **Custom merge rules** controls how settings from multiple sources combine. Enter an object such as `{ "files.associations": "replace" }`. Expand **Merge rule example** for nested rules or see [merge strategies](#merge-rules).

Choose **Save global rules** to save all three fields in Default’s user settings. The manager recalculates differences for every managed profile, including those that do not inherit from Default. Apply changes separately. Save or discard the global draft before applying either resource from Default.

If a change creates a conflict, the manager lists the affected profiles and fields and keeps your draft. For example, if Work requires `example.scratch` in its `install` list, remove the ID from the proposed global ignore list or resolve Work’s requirement first. No other profile’s rules are rewritten.

### Inspect built-in settings rules

Choose **View exclusions** or **View merge rules** to open **Built-in settings.jsonc**. Both buttons jump to the relevant section of the same read-only tab. You can search, fold and copy rules there. The extension creates no file on disk. The tab shows saved rules and setting names only. Saving or refreshing the manager updates it and leaves unsaved edits out.

The numbers on each button mean **your saved entries + built-in entries**. For example, **2 + 10** means you saved two top-level merge rules and the extension supplies ten. A saved rule can override a built-in rule, so the same key can appear in both counts. The general `replace` fallback adds nothing to the count.

![The read-only tab shows that files.associations normally uses shallow merging and the saved rule changes it to replace.](images/builtin-settings.png)

- **Default → Global rules → View exclusions** lists your global ignore paths and everything outside ordinary settings inheritance. Three entries always appear. They cover the extension’s own `profileCombination.*` keys, the VS Code sharing list `workbench.settings.applyToAllProfiles` and legacy `mcp` server configuration. The other entries depend on which application settings VS Code has registered and which settings you share across profiles. **Refresh** picks up newly registered settings.
- **Default → Settings → View exclusions** lists Default’s own ignore paths, the three fixed entries and the application or shared settings found in Default. Ignoring a key here stops Default from supplying it. If no other source or override supplies that key, applying to a target can remove its previous value. Use a global ignore to preserve each profile’s local value or absence.
- **View merge rules** shows the [built-in strategies](#merge-rules) and your saved rules, including exceptions for nested keys. Comments beside the built-in entries identify saved overrides.

In any profile’s **Settings** tab, expand **Global rules** to reach both global views. The number on the foldout counts only your saved global ignore paths and custom merge rules.

**What does an overlap mean?** In the example below, **2 + 4 · 1 overlap** means Default has two saved ignore paths and four automatic exclusions. One saved path, `window.newWindowProfile`, already has global protection. Open **View exclusions** and look for `Already protected` beside the path in `savedIgnore`. You can leave the entry in place. Each saved path counts separately, even when Default has no value for that key. A match between two handwritten ignore lists alone does not count.

![Default’s Settings tab shows one automatically protected path in Ignore and two in the expanded Global rules summary.](images/default-exclusions.png)

The list depends on the settings registered in the current VS Code window. Local, WSL, SSH and container windows all protect application settings, including machine-specific application settings such as `security.allowedUNCHosts` when Windows registers it. Ordinary machine settings and unregistered keys still follow your inheritance rules.

### Enter JSONC values

In **Settings** and **Global rules**, enter just the value for each field. Use braces for an object and brackets for an array. You can include comments and trailing commas inside the brackets or braces. The manager checks each field when you leave it and checks the whole tab when you save. You can save a different tab while the current draft is incomplete.

If you clear a box, saving restores `{}` or `[]` in the editor. Clearing an ignore list or custom merge rules removes that field and its internal comments from the file. When both **Setting overrides** and **Remove & block inheritance** are empty, **Keep managing settings even with empty declarations** controls whether the file retains an empty declaration. **With no settings source, applying an empty declaration clears all managed settings.** See [how to release a resource](#choose-what-to-manage).

### Choose the Apply scope

Start in **Settings** or **Extensions**. Apply works on that resource throughout the selected scope. It follows only saved source links with the corresponding switch enabled. It includes closed profiles and visits each downstream target once, even if multiple paths reach it. Each target uses all its own sources and overrides.

| Where you start                                      | Main Apply button                              | Arrow menu                                       |
| ---------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------ |
| Target without downstream profiles for this resource | Update this target only.                       | None                                             |
| Target with downstream profiles                      | Review this target and all downstream targets. | **Apply to this profile only** affects this run. |
| Default or an ordinary root                          | Review downstream targets only.                | None                                             |

![The arrow on Work’s Settings tab opens Apply to this profile only.](images/apply-options.png)

For example, Default supplies settings to Work, which supplies settings to Review. Applying settings from Work includes Work and Review. A profile that inherits only Work’s extensions stays out. The preview lists each profile and shows what would change, including local values that would be replaced. **Confirm and apply** approves the listed changes once. **Cancel** and **Back to profile** return without writing.

![One preview shows the current and proposed font sizes for Work and Review.](images/apply-downstream.png)

The manager calculates whether each action has work to do when you open, refresh, save, validate, apply or import. If Work matches its definition after Import, **Import…** and **Apply to this profile only** are disabled. The main button stays available if Review still needs an update. If a rule, file or check blocks the operation, read the message before retrying.

### Check all managed profiles

Select **Validate** at the top of the manager or run **Profile Combination: Validate Configuration**. This read-only check includes profiles you haven’t opened. It uses unsaved settings files in the current window, including sources and Default. Save manager drafts first to include them.

The notification reports configuration issues and differences from profile definitions separately. If Work defines a font size of 16 but currently uses 14, you’ll see one setting difference even with no configuration issues. Choose **Show Report** to see counts by profile in **Output → Profile Combination**. Each affected profile counts once, even if both settings and extensions differ.

- The **settings count** includes missing, extra and changed managed settings. Open the profile’s **Settings → Validate** to see the values.
- The **extension count** includes missing requirements, confirmed extras and installed extensions marked for removal. Validation stays offline, so it counts possible extras separately as **pending verification**. For example, a missing package might depend on an installed tool. **Extensions → Differences** also shows pending and blocked rows.
- **Definition comparison incomplete** means some inputs could not be checked. For example, an unreadable extension list can leave the settings comparison available. Review the report and **Problems**, fix the affected inputs and validate again.

The per-profile summary omits setting names, values and extension IDs. Differences alone don’t block Apply or Import. The manual check works even when editor warnings are off.

### Check, apply or import settings

Use **Validate** in the Settings heading to compare the selected target’s current managed values with its saved definition, including inherited values. It lists missing, extra and changed settings.

![Work’s settings comparison shows a changed font size and two missing settings.](images/profile-validation.png)

For a single target, VS Code opens a read-only diff. Click the check mark in the editor title to confirm, or close the diff to cancel.

| Action                           | Left side                                         | Right side                                             |
| -------------------------------- | ------------------------------------------------- | ------------------------------------------------------ |
| **Apply…** for this profile only | Current managed settings                          | Settings after applying the definition                 |
| **Import…**                      | Current local `profileCombination.settings` rules | Rules after accepting all current settings differences |

Import always changes only this target’s rules. It leaves actual settings, extensions and downstream profiles untouched. See [how missing values affect Import](#keep-existing-settings) before confirming. A settings operation never installs or removes extensions.

### Edit extension rules

The status beside **Extensions** covers the selected profile. **Up to date** can appear while a downstream profile still needs an update. Hover over the info icon beside a group’s count to see what it means, even when the group is collapsed. Both toolbar rows stay visible as you scroll. Use the search field and **Differences** on the right to narrow the list. In a narrow window, look for the funnel icon and the difference count.

1. Hover over an editable extension or group heading to reveal its checkbox. You can also press Tab to focus a checkbox and Space to toggle it. On devices without hover, checkboxes stay visible. Selecting one extension reveals all available checkboxes across groups. A group checkbox selects or clears matching editable rows in that group. A dash means some are selected. Click an extension’s name or icon to open its details.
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

Dependencies and pack members appear with the tool that brings them in. Choosing **Install** for a dependency gives it its own requirement, even if it already appears under **Install**. **Awaiting checks** holds possible extras while a missing package could still require them. You can select these rows.

![Work’s Extensions tab with Python Debugger and Data Viewer checked in different groups. The toolbar shows Move to (2).](images/profile-extensions.png)

**Apply** covers the full managed extension list for every target in scope, including unchecked rows and those hidden by filters or collapsed groups. When applying only to the selected target, the manager runs [installation and removal checks](#extension-requirements) and immediately installs or uninstalls tools when safe. **There is no second prompt for a single target.** If the scope includes downstream profiles, review the changes and confirm once. Settings stay unchanged.

### Why an extension appears twice

Suppose Work requires Data Viewer and VS Code also provides it to all profiles. Search for its ID with **Differences** off. **Protected** shows why Apply leaves it alone. **Install** shows Work’s rule in gray. You have one extension and a saved rule that can take effect again if sharing stops.

![Data Viewer appears under Install with a gray background and under Protected as provided globally.](images/protected-rule.png)

Hover over the rule for details. A local **Ignore** rule also appears in gray when VS Code shares the extension or **Global rules** already ignore it. Other protected entries, such as local VSIX installations, show their own reason. A request to remove a globally shared extension is a conflict.

Neither row can be selected for **Move to**. **Clear local rule** edits the draft. Choose **Discard** to restore the rule or **Save rules** to remove it from the definition. Saving leaves the installation alone and can change what downstream profiles inherit.

## Choose what to manage

Each target manages **settings and extensions independently**. Check the resource switches on its direct sources and the fields actually present in its user JSON.

| Resource   | A source enables it with | Local fields that also enable it            |
| ---------- | ------------------------ | ------------------------------------------- |
| Settings   | `"settings": true`       | `settings.override` or `settings.remove`    |
| Extensions | `"extensions": true`     | `extensions.install` or `extensions.remove` |

A single enabled source or listed field puts the whole category under management. An ignore list or `"profileCombination.sources": []` alone leaves the category untouched. A target’s unmanaged content stays local and never becomes a source for its children.

**An empty declaration is different from an omitted field.** Suppose Work has three ordinary Marketplace extensions, with no extension source. Here is what Apply does with each possible `profileCombination.extensions` object.

| Declaration                     | Result                                                                     |
| ------------------------------- | -------------------------------------------------------------------------- |
| Omitted                         | Keep all three outside management.                                         |
| `{ "install": ["antfu.vite"] }` | Keep or install Vite and its requirements. Remove other managed tools.     |
| `{ "install": [] }`             | Uninstall all three.                                                       |
| `{ "remove": ["antfu.vite"] }`  | **Uninstall all three.** Nothing in the definition requires the other two. |

The same rule applies to settings. With no settings source, an empty `override` or a lone `remove` list clears all managed settings. With a source, empty personal declarations still allow inheritance. To stop managing a resource, disable it on every source and omit both local fields in the table. In the editor, clear those lists and uncheck **Keep managing … even with empty declarations**. Ignored and shared items stay protected.

## Keep existing settings

**Import accepts all differences in the selected target’s managed settings.** It uses the current user file and the saved definition. There is no history of which side changed last. If you want to keep just a few values, edit the overrides or ignore list directly.

Suppose Default supplies a font size of `16`, and Work currently has `14` with no override. **Apply…** sets Work to `16`. **Import…** saves a local override of `14` in Work and keeps that value. If you want Work’s children to receive `14`, apply from Work after importing.

| Work’s actual setting compared with the definition                    | What Import does                                                            |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Already matches                                                       | Keep the existing rule, including an explicit override equal to the source. |
| Matches the inherited value, but a local rule requests something else | Clear the differing override or removal so Work follows the source again.   |
| Has a different value or exists only in Work                          | Record the current value as an override.                                    |
| Missing in Work but supplied by a source                              | Add a `remove` rule to keep it absent.                                      |
| Missing in Work and requested only by a local override                | Clear that override.                                                        |

**A missing value counts even if you just saved a rule and have yet to apply it.** On a new empty target, applying brings in the source’s settings. Importing first can exclude them all. A read failure blocks the operation. Ignored items and resources outside management never enter the comparison.

To keep a manually installed Marketplace extension on a target, use **Extensions → Move to → Install** to require it, or **Ignore** to leave its installation alone. Choose **Remove** to block an inherited tool. Save the rules before applying. There is no extension import.

## Choose a source

In the target’s **Metadata** tab, click **Add source** and choose a profile. The menu closes and the new source appears at the end of the list. You can also use the arrow keys and press **Enter** to add a source or **Esc** to cancel.

![Work’s Add source menu shows Default, Firmware with its custom ID, Python as a root and Web as a target.](images/add-source.png)

Review the new row before selecting **Save metadata**. Both **Settings** and **Extensions** start checked. Clear either switch to exclude that resource. To add another source, open the menu again. It omits sources already in the list. **Add source** is disabled when no choices remain.

| Profile        | How to use it                                                                                                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Default**    | Reference it explicitly using `"builtin": "default"`. The extension reads its current settings and installed extensions. It needs no root flag or ID.                                     |
| **Root**       | [Start managing it as a root](#start-managing-a-profile) or set `profileCombination.root` to `true`. Edit its ordinary settings and extensions directly. Apply to update its descendants. |
| **Target**     | Add one or more sources, or set `profileCombination.sources` to `[]` to manage it independently. Other targets can inherit from it.                                                       |
| **Rules only** | An ID or ignore list alone leaves a profile outside target writes. Declare a root or target before using it as a source.                                                                  |
| **Unmanaged**  | Browsing leaves the profile outside validation, apply and import. Choose a role and click **Start managing** to add it.                                                                   |

**Default is optional.** A profile with independent settings and extensions inherits Default’s ordinary values and installations only through a source relationship. A copy made when creating a profile is a one-time snapshot. [Individual items shared by VS Code](https://code.visualstudio.com/docs/configure/profiles#_apply-a-setting-to-all-profiles) and Profile Combination’s global rules can affect any profile. See [whole-resource sharing](#profiles-that-share-resources-with-default) if the manager labels a profile **Shared**.

### Names, IDs and order

Each entry in `profileCombination.sources` needs **one** reference and **both** boolean switches, `settings` and `extensions`. Turn on at least one. Clearing `extensions` skips extension requirements from that source.

| Reference              | Matches                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `"builtin": "default"` | The built-in Default profile.                                                                                     |
| `"profile": "Python"`  | The exact, case-sensitive name of an ordinary profile. The name `Default` is reserved.                            |
| `"id": "base"`         | The unique `profileCombination.id` declared by an ordinary profile. The reference survives a display name change. |

List a source only once per target. Use distinct names even with IDs. If a source was deleted and recreated, verify its identity before using **Review binding**. A missing ID never falls back to a display name.

In **Metadata → Sources**, use the arrows to reorder sources, then select **Save metadata**. Later explicit values win, then the target’s local choices take priority. A shared ancestor contributes once per resource. For example, Frontend and Backend both inherit a font size of `14` from Base. Frontend sets `16` and Backend keeps following Base. A target that lists Frontend then Backend gets `16`.

### Trace inheritance paths

**Manage Profiles** opens on **Inheritance tree** with **All** selected. If the manager is already open, the command brings it back with your current view and edits intact. Close the tab and reopen it to start on the full tree again.

Hover over a profile or use **Tab** to focus it. The tree highlights every path through that profile, from its original sources to its last downstream targets. Select a profile to open its details. Returning to the overview clears the selection.

For example, Review inherits from Python both directly and through Work. [Hovering over Work](images/inheritance-hover.png) highlights the path through Work and dims the direct link from Python to Review.

In **Metadata**, the tree shows only saved paths through the profile you’re viewing. Its card stays highlighted. Here, Work is open while **● Current** marks Review as the profile active in VS Code.

![Work’s tree shows Default and Python feeding Work, then Work feeding Review. The direct link from Python to Review is absent.](images/profile-paths.png)

- Each tree has its own **All**, **Settings** and **Extensions** filters. The numbers keep each target’s original source order. If no links match in **Metadata**, the profile’s own card remains visible.
- Drag the background, a line or its label to pan. Hold **Ctrl** and scroll to zoom at the pointer, or use **−** and **+**. Select the percentage to restore 100% and the initial position.
- Choose **Save metadata** to update the paths after editing sources. Save or discard pending edits before opening another profile. If you change an icon or edit JSON outside the manager, select **Refresh**.

### Change a role or remove a source

Removing a source can leave a target without a previously inherited item. Check the target’s setting differences and extension groups before applying. If you remove the last source for a resource and omit its local declarations, management of that category ends and its current contents stay in place.

To turn a target into a root, clear and save its overrides, install requirements and removal rules in their respective tabs. Keep any ID and ignore lists. In **Metadata**, clear the sources, enable **Read-only root** and save. The profile keeps its current settings and installed extensions. If you later switch back to a target, review settings and extension rules before applying.

## Configuration reference

Edit the profile’s **user** `settings.json`. Keep `profileCombination.*` keys at the top level. Workspace, folder and remote settings do not define inheritance.

| Key                                        | Where it belongs | Purpose                                                                           |
| ------------------------------------------ | ---------------- | --------------------------------------------------------------------------------- |
| `profileCombination.root`                  | Ordinary profile | Use current settings and installations as a read-only source.                     |
| `profileCombination.id`                    | Ordinary profile | Give other profiles a stable reference.                                           |
| `profileCombination.sources`               | Target           | List sources in order and choose resources for each.                              |
| `profileCombination.settings`              | Target           | Set `override`, `ignore` and `remove` for settings.                               |
| `profileCombination.extensions`            | Target           | Set `install`, `ignore` and `remove` for extension IDs.                           |
| `profileCombination.global.settings`       | Default          | Set `ignore` and `mergeRules` across profiles.                                    |
| `profileCombination.global.extensions`     | Default          | Set `ignore` across profiles.                                                     |
| `profileCombination.enableLanguageService` | Default          | Show setting origins and difference warnings across profiles. Defaults to `true`. |

Roots and Default use only `ignore` in their own settings and extension rules. Edit the `profileCombination.global.*` keys in [Default → Global rules](#edit-global-rules) or use **Open JSON** in Default. If the file cannot be parsed, repair it in VS Code and refresh the manager.

The language service preference is an application setting. It never starts management, participates in inheritance or gets copied by Apply or Import.

### Keep, ignore or remove

For a dedicated source, create an independent profile named **Base**. In Base’s user settings, add a root with a custom ID.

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

Removing a local declaration lets the source supply the item again. Deleting an ordinary setting in VS Code and importing that edit has a different effect. If a source still provides the setting, import records a removal to keep it absent. To record an extension exclusion, use **Move to → Remove**.

An ignored item can still reach a descendant from an earlier ancestor. A removal blocks earlier sources. Only a later explicit value or requirement can bring the item back.

Keep the three choices disjoint, including parent and child paths. A global ignore also conflicts with a local override, install or removal. Clearing an ignore rule brings the item back into the next comparison for that resource.

**If validation flags a protected setting**, remove the conflicting entry from `override` or `remove`. Earlier versions could silently skip a protected entry in `remove`. The manager now keeps the file intact and blocks settings Apply and Import for the affected profiles until you fix the conflict. You can still manage extensions and independent branches.

**Check the remaining rules before applying.** With no settings source, a lone `remove` list can clear every managed setting, even when the list is empty. An empty `override` has the same effect. To [stop managing settings](#choose-what-to-manage), omit both fields or clear both boxes and uncheck **Keep managing settings even with empty declarations**. Save, validate and review the changes.

### Merge rules

Local ignore lists add to the global lists. This example shows both global keys in **Default’s user settings**. File associations move together, while the fields of the `Dev Bash` terminal profile merge independently.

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

**Apply** makes each managed installation list match the resolved definition. It installs missing Marketplace IDs and removes every extra managed ID, including tools you installed by hand from the Marketplace. An extension that was once in `install` can be removed when you delete that declaration. To keep a particular tool, declare its ID or use `ignore` to keep its current local state.

- **Requirements** come from enabled sources and personal `install` lists. A root supplies its actual Marketplace installations, including disabled extensions. A target supplies its definition. Existing versions, channels and enablement stay as they are. A missing tool gets a compatible stable version selected by the local VS Code CLI.
- **Dependencies** follow the extensions that require them. Removing a required dependency is a configuration error. **Extension pack members** are included by default. Use `remove` to exclude an optional member or `ignore` to leave it untouched. Once the last requirement disappears, Apply can remove the dependency or member.
- **Provided locally** covers VSIX, development and unknown installations. They stay local. If one matches a required Marketplace ID, it satisfies that ID here. Apply leaves the local copy in place. A separately declared Marketplace requirement still reaches descendants.
- **Provided globally** covers extensions that VS Code [applies to all profiles](https://code.visualstudio.com/docs/configure/profiles#_apply-an-extension-to-all-profiles). Clear a conflicting `remove` rule or disable sharing in VS Code. Personal requirements can take effect again when sharing ends. Built-in extensions and Profile Combination itself are protected.

Search the manager by name or ID. Select a row to open VS Code’s extension details, or choose **Open Marketplace** if the editor cannot open. Check the active profile and installation location before making a manual change. Selecting a row in the manager leaves the active window’s profile unchanged.

### What the preview checks

When Apply includes downstream profiles, the preview groups installs, uninstalls, retained items and skipped targets by profile. It shows which tool requires a dependency and warns when an entire category would be cleared. You can cancel and edit the rules before trying again.

In this example, a root called Python provides a sample extension pack called Python Tools. Work inherits the pack and already has its debugger. The preview shows the missing pack and its configuration helper under **Install**. The debugger stays installed.

![Work’s extension preview lists the pack and a missing member.](images/apply-extensions.png)

If the source stops supplying all three tools and Work has no other requirements, applying from Python produces [a warning and a list of all three removals](images/clear-extensions.png). To keep individual tools, add install or ignore rules to Work.

### Review changes during Marketplace checks

While VS Code checks missing extensions, you can jump to another target, search by name or ID, and open extension details. Filtering affects only what you see. Confirmation covers all ready targets.

![Work’s Python Tools check is in progress. Python Debugger is awaiting dependency checks.](images/check-extensions.png)

- **Queued** extensions are waiting for a check. A spinner marks each active check. The footer counts completed checks across all targets. A shared ID is checked once per preview. New dependencies can increase the total.
- **Awaiting dependency checks** lists installed extensions that a missing package might require. These items stay out of the removal count until the checks finish.
- **Stop checks** keeps the preview open for reading and marks unfinished checks **Not checked**. **Check again** rereads the local files and restarts the checks. Returning to the profile or closing the manager also stops the checks. You can confirm only after the plan is ready.

**What gets downloaded?** To check a missing ID, the desktop VS Code CLI may download the full Marketplace package and install it in a temporary directory. The extension checks the package identity, compatibility, dependencies, pack members and installation scope. A preview leaves your profiles and installed extensions untouched. Execution rechecks the plan and may download packages again. Browsing profiles, validation and import work offline.

If a required package cannot be verified, an uninstall might remove a retained member, or a tool only installs globally, Apply skips **that entire target** and reports why. Other targets can continue. Descendants still use the skipped target’s definition when it can be resolved. A configuration error or ambiguous identity in the selected scope blocks the operation. If inputs change after preview, refresh and review again before writing.

After writes start, an unexpected failure stops subsequent steps. Review completed, failed, skipped and unexecuted steps. Completed changes remain in place. Validate and preview again before retrying.

Keybindings, snippets, tasks, version pins, enablement and extension data stay outside inheritance.

## Privacy and Settings Sync

Profile Combination compares saved rules with current values each time. It keeps local source identity bindings on the desktop. Closing a preview discards the review. There is no saved comparison history or undo log.

VS Code [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync) can transfer definitions. Excluding an ordinary setting from account sync may still leave a copy in `profileCombination.settings` or a legacy `profileCombination.state` field. Use `settingsSync.ignoredSettings` to exclude entire fields as needed. Profile Combination’s `ignore` rules govern inheritance only.

On a new device, check the local profile names, settings and installations before applying or importing. A warning about the [100 KB settings limit](https://code.visualstudio.com/docs/configure/settings-sync#_resolve-data-limits) means the file may be too large for account sync. You can still use it locally.

## Troubleshooting

Run **Profile Combination: Validate Configuration**. Select an issue in **Problems** to open its location, or choose **Show Report** to [review differences by profile](#check-all-managed-profiles). VS Code handles ordinary setting names and value types.

| Symptom                                   | What to check                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A profile is missing from the source list | Check for sharing with Default, declare a root or target, and check its exact name, unique ID and any **Check** indicator. Default uses `builtin`.                       |
| A source was recreated                    | Confirm that the new profile is the one you intend. Use **Review binding** on the target to accept the current direct sources.                                           |
| Changes do not appear                     | Save the file, refresh the manager and check the resource switches. Import settings edits or update extension rules on the target before applying to descendants.        |
| Validation reports a blocker              | Save pending user settings edits. Check which file, extension list or desktop tool the operation needs.                                                                  |
| Cannot verify protected settings          | VS Code may still be registering settings. The manager retries automatically. If the message persists, refresh the manager and validate again.                           |
| Settings protection changed               | Open a fresh preview and review the changes. The previous confirmation expired because VS Code’s list of application settings changed.                                   |
| Apply is disabled                         | Check that the resource is managed and save or discard drafts. An up-to-date scope has no changes. Check any reported problems in the affected profiles.                 |
| A downstream profile has errors           | Fix the listed rules or references and refresh. On a target, you can use **Apply to this profile only** if its own inputs are valid.                                     |
| A write stopped partway through           | Inspect completed, failed and skipped steps. Earlier changes remain. Check actual settings and installations before retrying.                                            |
| Cannot verify dependencies                | Check the profile and version in the message. One unreadable manifest can block several removals. Repair the installation in VS Code and refresh the preview.            |
| Check failed                              | Read the reason on the extension row. Check the ID, network, desktop CLI and installation scope. Portable installations may prevent an isolated check.                   |
| Shared package differs                    | Check the package source. If you trust it, switch to the affected local profile, install it manually in VS Code and refresh the preview.                                 |
| VS Code data is unavailable               | Use a desktop window and check the local installation. The extension needs to recognize the desktop profile directory and, for extension changes, the local VS Code CLI. |

When you apply an extension to all profiles, an old entry can remain in a profile after VS Code removes its directory. If the verified global package has the same Marketplace identity, the dependency check can use that package. If both versions are present, it checks both. Leave VS Code’s installation records intact.

VS Code may reuse an extension directory across profiles. Before installing into another profile, Profile Combination checks the original package files against the isolated copy. It recognizes specific Pylance index files and a verified Python runtime. An unexpected file, a changed package file or an unrecognized runtime can still block the install.

[Report a problem](https://github.com/inaku-Gyan/profile-combination/issues) with your OS, VS Code version, extension version and steps to reproduce. Use fictional names and values. Omit private paths and any legacy sync data.

## Upgrade an older configuration

You can keep your 1.0 source references and rules. Upgrading to 2.0 leaves your settings and installed extensions in place. **Review the rules before your first Apply.** In 1.0 you installed missing extensions manually. In 2.0 Apply installs missing Marketplace requirements and removes managed extras, even if you installed them yourself.

1. **Back up and validate.** Save a copy of each profile’s user settings and extension list. Run **Profile Combination: Validate Configuration**, then open **Profile Combination: Manage Profiles**. Profiles that [share all settings or extensions with Default](#profiles-that-share-resources-with-default) are now unmanaged for both resources.
2. **Check what each target manages.** With no source for a resource, a lone `remove` list can [clear the entire managed category](#choose-what-to-manage). For example, if Work has three eligible extensions and only a rule to remove one, Apply can uninstall all three. With no extension source, `install: []` also clears managed extensions. With no settings source, `override: {}` clears managed settings.
3. **Keep the extensions you need.** Review existing `profileCombination.extensions.install` IDs, including those added by a previous Import. Each requests a Marketplace extension. For an extra you want to keep, use [**Move to → Install**](#edit-extension-rules) to require it or **Ignore** to leave it alone. Choose **Save rules**. **For a single target, Extensions → Apply acts immediately after checks pass.** Unchecked and filtered-out rows are included.
4. **Review settings separately.** Use **Settings → Validate** to compare current values with saved rules. [**Import…**](#keep-existing-settings) writes every managed difference into this target’s settings rules. Importing into an empty target can block all inherited settings. Review the diff before confirming.
5. **Check the scope.** The main [Apply button](#choose-the-apply-scope) includes downstream profiles that inherit the selected resource. Review the preview or choose **Apply to this profile only** from the arrow menu to limit the change.

The manager’s **Settings** and **Extensions** tabs replace the all-profile commands. Version 2.0 removes forced operations, terminal requests and the CLI guide. There is no sync state to rebuild. The extension ignores any old `profileCombination.state` field and leaves it in place, even when you stop managing a profile. It can contain previous settings. Keep it private or remove it manually from user settings.
