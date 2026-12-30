# Profile Combination

[![Visual Studio Marketplace version](https://vsmarketplacebadges.dev/version-short/inaku-Gyan.profile-combination.svg)](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination)
[![VS Code 1.100 or later](https://img.shields.io/badge/VS%20Code-1.100%2B-007ACC)](https://code.visualstudio.com/download)
[![CI on main](https://github.com/inaku-Gyan/profile-combination/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/inaku-Gyan/profile-combination/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/github/license/inaku-Gyan/profile-combination)](LICENSE)

Combine settings and Marketplace extensions from multiple VS Code profiles. Let **Work** follow **Default** for editor settings, use **Python** for language tools, and keep its own two-space tabs. You decide when changes take effect.

[Install from the Marketplace](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination) · [Download a VSIX](https://github.com/inaku-Gyan/profile-combination/releases/latest) · [User guide](docs/user-guide.md) · [Build from source](CONTRIBUTING.md#development)

> **Upgrading from 1.0?** Run **Profile Combination: Validate Configuration** and [review your rules and downstream profiles](docs/user-guide.md#upgrade-an-older-configuration) before your first Apply. For a single target, **Extensions → Apply** installs missing Marketplace extensions and removes managed extras without a second prompt. It includes unchecked and hidden rows. To keep an extra, choose **Move to → Install** or **Ignore** and save the rules.
>
> With no extension source, a lone `remove` rule can [uninstall every managed extension](docs/user-guide.md#choose-what-to-manage). The same risk applies to settings.

![Work is the current profile. It inherits settings from Default and extensions from Python.](docs/images/inheritance-tree.png)

**● Current** marks the profile this VS Code window is using. Hover over a profile or focus it with the keyboard to [trace its sources and downstream targets](docs/user-guide.md#trace-inheritance-paths). Select a profile to open its details without switching the window’s profile.

Requires desktop VS Code 1.100 or later. For a downloaded package, run **Extensions: Install from VSIX...** in the Command Palette.

## Inherit settings from Default

**Default is VS Code’s built-in profile and an optional source.** Choosing another profile for new windows leaves these links unchanged. Work can inherit Default’s settings, extensions or both. Applying from Default updates only profiles that inherit the selected resource. To set ignore lists or merge strategies for every managed profile, open [Default → Global rules](docs/user-guide.md#edit-global-rules).

> **Check the scope before applying.** Apply updates the selected profile and all profiles that inherit that resource from it, including through intermediate profiles. It can replace local settings and remove extra Marketplace extensions. Use the arrow next to Apply to update just the selected target.

Create an empty **Work** profile with independent settings and extensions in the [VS Code Profiles editor](https://code.visualstudio.com/docs/configure/profiles#_create-a-profile). For an existing profile, [review what to keep](docs/user-guide.md#keep-existing-settings) before applying.

Suppose Default has `"editor.fontSize": 16`. Work will inherit all eligible settings from Default and keep its own tab size.

1. In a window with the extension enabled, run **Profile Combination: Manage Profiles**.
2. Select **Work** under **Unmanaged**, choose **Use as a target**, then select **Start managing**. This saves an empty source list. Work’s current settings and extensions stay in place.
3. In Work’s **Metadata** tab, click **Add source** and choose **Default** from the menu. In the new row, keep **Settings** checked, clear **Extensions** and select **Save metadata**.

   ![Work’s Metadata tab shows the source switches and the saved path from Default to Work.](docs/images/profile-metadata.png)

4. In **Settings**, enter `{ "editor.tabSize": 2 }` in **Setting overrides** and select **Save settings**. Saving a definition leaves Work’s current values unchanged.
5. Choose **Validate** next to **Settings** to compare the current values with the saved definition. Choose **Apply…** to review Work’s settings in VS Code’s diff editor. Click the check mark in the editor title to confirm or close the diff to cancel.

![Work’s Settings tab with a tab size override, two JSONC arrays and controls for saving, validating, applying and importing.](docs/images/profile-settings.png)

Under **Work → Open JSON**, look for `"editor.fontSize": 16` and `"editor.tabSize": 2`. Change Default’s font size to `18`, refresh the manager and apply again. Work follows it to `18` and keeps its tab size of `2`.

## Trace a setting in the editor

Open a profile’s user `settings.json` and hover over a key or value. In Work, the font size shows **Inherited from Default** and the tab size shows **Local override**. Yellow warnings mark differences from the definition. Hover to see what Apply would change, or select **Manage This Profile** at the right of the editor tabs to open the matching profile.

Run **Profile Combination: Validate Configuration** to refresh the warnings immediately. To turn off [setting hovers and warnings](docs/user-guide.md#trace-settings-in-the-editor) across profiles, set `"profileCombination.enableLanguageService": false` in Default’s user settings. The management button and manual checks stay available.

## Apply or import?

| Goal                                            | In **Profile Combination: Manage Profiles**                                                                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Update settings or extensions from saved rules  | Select a profile, open **Settings** or **Extensions** and choose **Apply**. When there are downstream profiles, review changes by profile and confirm once. |
| Update only the selected target                 | Open the arrow next to **Apply** and choose **Apply to this profile only**. A target without downstream profiles has a single button.                       |
| Keep edits made directly to a target’s settings | Choose **Settings → Import…** and review the rule changes. Apply separately when you want to update downstream profiles.                                    |
| Keep a manually installed Marketplace tool      | In **Extensions**, select the tool, choose **Move to → Install** or **Ignore**, then save the rules.                                                        |
| Check all managed profiles                      | Select **Validate** at the top or run **Profile Combination: Validate Configuration**. Choose **Show Report** for difference counts by profile.             |

Global validation reports configuration issues and [differences from each definition](docs/user-guide.md#check-all-managed-profiles) separately. For example, if Work defines a font size of 16 and currently uses 14, validation reports one setting difference even when the rules are valid. Extensions that need further verification have a separate count.

![Work can apply settings to itself and Review, or use the menu to update Work alone.](docs/images/apply-options.png)

**Import uses every current settings difference.** If a setting is missing locally, importing can block inheritance or clear a newly saved override. Check the diff before confirming. Each action is disabled when it has nothing to change. Saving a file or switching profiles never starts an update.

## Combine two sources

To build the tree above, select an unmanaged **Python** profile, choose **Use as a root** and select **Start managing**. In Work, add Python as a second source with only **Extensions** checked. Select **Save metadata**. The tree below **Sources** highlights Work and shows both connections.

In Work’s **Extensions** tab, hover over a group’s info icon to see what Apply will do. Hover over an editable row to reveal its checkbox. Select extensions across groups and choose **Move to** on the left above the list to change their rules together. Use **Add by ID** for a missing tool. Select **Save rules**.

**Apply** covers every managed extension in scope, including unchecked and filtered-out rows. For Work alone, it installs missing requirements and removes extras as soon as the checks pass, without a confirmation prompt. [Review the groups and protection rules](docs/user-guide.md#edit-extension-rules) before applying.

You can also edit Work’s user `settings.json` directly. This example adds a local exception for the minimap.

```json
{
  "profileCombination.sources": [
    { "builtin": "default", "settings": true, "extensions": false },
    { "profile": "Python", "settings": false, "extensions": true }
  ],
  "profileCombination.settings": {
    "override": { "editor.tabSize": 2 },
    "ignore": ["editor.minimap.enabled"]
  }
}
```

The `ignore` rule lets you toggle the minimap in Work without tracking the change. Each source switch controls only what that source contributes. Later explicit values take priority, and Work’s overrides win.

To [stop managing a profile](docs/user-guide.md#stop-managing-a-profile), open **Metadata**, select **Stop managing…** below the tree and confirm. Hover over a disabled button to see what needs attention. This action clears the profile’s rules and local source bindings. Its current settings and installed extensions stay in place.

- **Downstream preview** — Review [installs, dependency changes and removals](docs/user-guide.md#extension-requirements) while VS Code checks missing packages in a temporary folder. You can stop the checks and keep reading the preview.
- **Scope** — A source or local declaration enables [strict management of that resource](docs/user-guide.md#choose-what-to-manage). With no extension source or install list, even a single `remove` rule requests removal of **every managed extension**.
- **Shared profiles** — Profiles using Default’s entire settings file or extension list appear under **Unmanaged**. [Give them independent resources in VS Code](docs/user-guide.md#profiles-that-share-resources-with-default) to manage them here.
- **Remote windows** — Only desktop profiles change. When VS Code on Windows connects to WSL, you manage Windows profiles.
- **Privacy** — The extension no longer saves sync history. An old `profileCombination.state` field stays in place until you remove it. It can contain [earlier settings](docs/user-guide.md#privacy-and-settings-sync).

## Learn more

[Configuration reference](docs/user-guide.md#configuration-reference) · [Apply scope](docs/user-guide.md#choose-the-apply-scope) · [Troubleshooting](docs/user-guide.md#troubleshooting)
