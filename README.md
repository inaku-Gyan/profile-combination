# Profile Combination

[![Visual Studio Marketplace version](https://vsmarketplacebadges.dev/version-short/inaku-Gyan.profile-combination.svg)](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination)
[![VS Code 1.100 or later](https://img.shields.io/badge/VS%20Code-1.100%2B-007ACC)](https://code.visualstudio.com/download)
[![CI on main](https://github.com/inaku-Gyan/profile-combination/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/inaku-Gyan/profile-combination/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/github/license/inaku-Gyan/profile-combination)](LICENSE)

Combine settings and Marketplace extensions from multiple VS Code profiles. Let **Work** follow **Default** for editor settings, use **Python** for language tools, and keep its own two-space tabs. You decide when changes take effect.

[Install from the Marketplace](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination) · [Download a VSIX](https://github.com/inaku-Gyan/profile-combination/releases/latest) · [User guide](docs/user-guide.md) · [Build from source](CONTRIBUTING.md#development)

![Work is the current profile. It inherits settings from Default and extensions from Python.](docs/images/inheritance-tree.png)

**● Current** marks the profile this VS Code window is using. Here, Work stays current while the tree highlights Python, the last profile you viewed. Selecting a profile in the manager opens its details without switching the window’s profile.

Requires desktop VS Code 1.100 or later. For a downloaded package, run **Extensions: Install from VSIX...** in the Command Palette. [Using an older comparison state?](docs/user-guide.md#upgrade-an-older-configuration)

## Inherit settings from Default

**Default is an optional, read-only source.** Add it to each profile that should follow it, or inherit through another profile that already does. Default needs no setup.

> **Check the scope before applying.** A profile’s Settings and Extensions tabs update that profile only. The top-level Apply and Import tabs, Command Palette commands and terminal requests cover every managed target, including closed profiles. Import local changes you want to keep before applying.

Create an empty **Work** profile with independent settings in the [VS Code Profiles editor](https://code.visualstudio.com/docs/configure/profiles#_create-a-profile). If Work already has settings or extensions, [import them before applying](docs/user-guide.md#keep-existing-settings).

Suppose Default has `"editor.fontSize": 16`. Work will inherit all eligible settings from Default and keep its own tab size.

1. In a window with the extension enabled, run **Profile Combination: Manage Profiles**.
2. Select **Work** under **Unmanaged**, choose **Use as a target**, then select **Start managing**. This saves an empty source list. Work’s current settings and extensions stay in place.
3. In Work’s **Metadata** tab, click **Add source** and choose **Default** from the menu. In the new row, keep **Settings** checked, clear **Extensions** and select **Save metadata**.

   ![Work inherits settings from Default. Each source has its own Settings and Extensions switches.](docs/images/profile-metadata.png)

4. In **Settings**, enter `{ "editor.tabSize": 2 }` in the local overrides box and select **Save settings**. Saving a definition leaves Work’s current values unchanged.
5. Choose **Validate** next to **Settings** to compare the current values with the saved definition. Choose **Apply…** to review Work’s settings in VS Code’s diff editor. Click the check mark in the editor title to confirm or close the diff to cancel.

![Work’s Settings tab with the local tab size, rule lists and controls for saving, validating, applying and importing.](docs/images/profile-settings.png)

Under **Manage → Work → Open JSON**, look for `"editor.fontSize": 16` and `"editor.tabSize": 2`. Change Default’s font size to `18`, refresh the manager and apply again. Work follows it to `18` and keeps its tab size of `2`.

## Apply or import?

| What changed?                                                                        | What to do                                                                                                              |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| You edited a root, a source list or a local override.                                | **Apply Definitions** updates targets from their definitions.                                                           |
| You changed a target’s ordinary settings or installed or removed an extension there. | **Import Current Settings** records those edits in the target’s definition. Apply separately to update its descendants. |
| You want to check the configuration without writing.                                 | **Validate Configuration** lists issues in **Problems** and the **Profile Combination** output channel.                 |

In **Manage Profiles**, use [the profile tabs](docs/user-guide.md#work-on-one-profile) for a single resource or the top-level tabs for a batch preview. The Command Palette runs **Apply Definitions** and **Import Current Settings** directly when checks pass. If you see [older sync state](docs/user-guide.md#upgrade-an-older-configuration), you can still apply. Import opens a review first. Saving a file or switching profiles never starts a sync.

## Combine two sources

To build the tree above, select an unmanaged **Python** profile, choose **Use as a root** and select **Start managing**. In Work, add Python as a second source with only **Extensions** checked. Choose **Save metadata** and open **Inheritance tree** to verify both connections.

In Work’s **Extensions** tab, hover over a row to reveal its checkbox. Select extensions across groups and choose **Move to** on the left above the list to change their rules together. Use **Add by ID** for a tool that’s missing from the list. Select **Save rules**.

**Apply all extensions** covers every managed extension in Work, including unchecked and filtered-out rows. It installs missing requirements and removes extras as soon as the checks pass, without a confirmation prompt. [Review the groups and protection rules](docs/user-guide.md#edit-extension-rules) before applying.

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

To [stop managing a profile](docs/user-guide.md#stop-managing-a-profile), open **Metadata**, select **Stop managing…** at the bottom and confirm. This clears the profile’s definition, sync state and local source bindings. Its current settings and installed extensions stay in place.

- **Batch preview** — Review [installs, dependency changes and removals](docs/user-guide.md#extension-requirements) while VS Code checks missing packages in a temporary folder. You can stop the checks and keep reading the preview. VSIX installations and globally shared extensions stay under your control.
- **Scope** — A source or local declaration enables [strict management of that resource](docs/user-guide.md#choose-what-to-manage). With no extension source or install list, even a single `remove` rule requests removal of **every managed extension**.
- **Remote windows** — Only desktop profiles change. When VS Code on Windows connects to WSL, you manage Windows profiles.
- **Privacy** — Leave `profileCombination.state` untouched. It can contain readable settings and [sync across devices](docs/user-guide.md#privacy-and-settings-sync). There is no undo.

## Learn more

[Configuration reference](docs/user-guide.md#configuration-reference) · [Resolve conflicts](docs/user-guide.md#resolve-conflicts) · [Troubleshooting](docs/user-guide.md#troubleshooting)

For scripts and agents, run **Profile Combination: Show CLI Guide** to get [terminal examples](docs/user-guide.md#use-a-terminal-or-an-agent) with paths for this desktop. Send `{"op":"apply","preview":true}` for a read-only plan.
