# Profile Combination

Combine settings and extensions from several [VS Code profiles](https://code.visualstudio.com/docs/configure/profiles). For example, give **Work** the editor settings from **Base** and the extensions from **Python**, while keeping Work's own color theme.

**Sync is manual.** Preview all configured profiles together, including closed ones. Review changes from parent to child and confirm once. You can also [restore individual profiles](#restore-one-or-more-profiles) at any time.

[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination) · [Download a VSIX](https://github.com/inaku-Gyan/profile-combination/releases/latest) · [Build from source](CONTRIBUTING.md#development)

Requires desktop VS Code 1.100 or later. For a downloaded VSIX, run **Extensions: Install from VSIX...** from the Command Palette.

## Try it with one setting

**Base** is the source that provides a setting. **Work** is the target that inherits it.

1. In the VS Code Profiles editor, create **Base** and **Work**, each with its own settings. In Base, set **Editor: Font Size** to `16` in user settings. Leave it unset in Work. Save any open settings files.
2. In a window with the extension installed, run **Profile Combination: Manage Profiles** from the Command Palette. Select **Work** on the left. Under **Sources**, select **Base** and click **Add source**.
3. Keep **Settings** checked and clear **Extensions**. Click **Save configuration**. This saves the relationship. Work's font size hasn't changed yet.
4. Click **Preview sync for all**. Expand **New · inherit together** under Work to see `editor.fontSize` from Base. Check the other targets in **Sync all** too. The profile selected in **Manage** doesn't limit the sync.
5. Review Base's **Source only** section. This profile keeps its current settings and extensions. Confirming updates its [recovery point](#recovery-and-privacy), which can include previous settings and sync across devices.
6. Click **Apply all changes**, then **Apply changes**. Open **Manage** → **Work** → **Open JSON** to see `"editor.fontSize": 16` in Work's user settings. Canceling the confirmation leaves the saved source list in place and applies nothing.

## Review the next change

Change the font size in **Base** to `18`, save it and run **Profile Combination: Sync Profiles**. The preview shows Work's current value beside Base's new value.

| Choose               | Result in Work                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Inherit**          | Use `18` and follow Base in future reviews.                                                                |
| **Override**         | Keep `16` as Work's own setting.                                                                           |
| **Delete & exclude** | Remove Work's font size and block inheritance for that setting. Other VS Code settings scopes still apply. |

Choose an action for each change, then confirm the batch once. To follow Base again later, expand **Unchanged · manage overrides** and choose **Restore inheritance**.

### Resolve a conflict

You can edit Base's font size and Work's indentation between syncs. Both changes appear for review. A **Conflict** appears only when changes reaching the same item disagree. If both sides pick the same font size, you can still decide who manages it.

Suppose **Base → Python → Work** all used `14`. You change Base to `16` and Python to `18`. Decide Python's font size first. Choose **Override** for Python and Work can inherit `18`. Choose **Inherit** for Python and Work can inherit `16`. Changing your mind reopens only the affected choices downstream. Your indentation decision stays in place.

## Combine several profiles

In **Manage**, choose **Settings**, **Extensions** or both for each source. Use the arrows to reorder them. When two sources set the same key, the later explicit value wins. Work's local overrides take priority over both.

- **First sync.** Source-only items default to **Inherit**. Items unique to Work stay local. Matching values and extensions installed in both profiles appear under **Already present · keep local**. You can change these defaults. Review differing values and exclusions that conflict with local items.
- **Adding a source.** Accept entirely new items together. Existing overrides and exclusions still apply.
- **Removing a source.** Review items that lost their last source. Choose **Inherit** to accept their removal or **Override** to keep them locally.

A source can also inherit from other profiles. Shared ancestors contribute once per resource. A later exclusion removes an earlier contribution until another profile explicitly adds it back. An override in the middle of a chain can keep a change from reaching later profiles.

For example, if Base and Python both provide an extension and Python uninstalls it, Work can still inherit it from Base. If Python explicitly excludes that ID and comes after Base in Work's sources, the exclusion wins.

### Configure in JSON

Choose **Open JSON** to edit the same user `settings.json` that **Manage** updates. If you have a profile named **Python**, add or update these keys in Work. Work takes settings from Base and extensions from Python. If both Base and Work specify a theme, choose **Override** in the preview to keep Work's theme.

```json
{
  "profileCombination.sources": [
    { "profile": "Base", "settings": true, "extensions": false },
    { "profile": "Python", "settings": false, "extensions": true }
  ],
  "profileCombination.exclude": {
    "settings": [
      "editor.minimap.enabled",
      ["files.exclude", "**/*.js"],
      ["[python]", "editor.formatOnSave"]
    ],
    "extensions": ["eamodio.gitlens"]
  }
}
```

Use `profileCombination.exclude` to skip a whole setting, a path inside a setting or an extension ID. Include both resource switches for each source and set at least one to `true`. List each source once, using exactly one reference.

| Reference              | What it selects                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `"profile": "Base"`    | An ordinary profile by its exact, case-sensitive display name.                                               |
| `"id": "base"`         | A profile with `"profileCombination.id": "base"` in its own user settings. This reference survives a rename. |
| `"builtin": "default"` | The built-in Default profile, even if new windows open with a different profile.                             |

Setting `profileCombination.sources` to `[]` or removing the key ends inheritance and offers a cleanup preview. If a previously used settings file or source goes missing unexpectedly, fix it before syncing.

### Choose how settings merge

If Base hides `**/dist` and Work hides `**/build`, you can keep both patterns. The built-in rule for `files.exclude` lets you review each pattern separately.

| Strategy  | What you review together                                            | Built-in use                                                    |
| --------- | ------------------------------------------------------------------- | --------------------------------------------------------------- |
| `replace` | The entire setting                                                  | Default for most settings                                       |
| `shallow` | Each direct child, such as one named terminal and all its arguments | File patterns and associations, save actions, terminal profiles |
| `deep`    | Each nested property                                                | Workbench colors                                                |

Set `profileCombination.mergeRules` in the **Default** profile's user settings to change the rules for all profiles. This example groups file associations into one choice and treats all the colors for one theme as a unit.

```json
{
  "profileCombination.mergeRules": {
    "files.associations": "replace",
    "workbench.colorCustomizations": {
      "strategy": "deep",
      "children": {
        "[Default Dark Modern]": "replace"
      }
    }
  }
}
```

Use literal keys in `children` and exclusion paths. Dots stay in the key. Language blocks such as `[javascript]` and `[typescript][javascript]` stay separate and use the same rules. Arrays, scalars, explicit `null` and changes of type replace the entire value.

## What sync can change

- **Local profiles** — Default is a source only. Targets need independent settings. A target sharing Default's extensions can inherit settings only. In WSL, SSH and container windows, sync runs on the desktop computer. Workspace settings and remote installations stay untouched.
- **User settings** — Sync skips known application-wide and shared items. It leaves shortcuts, snippets, tasks, prompts, MCP servers, language models, UI state and private extension data alone.
- **Installed extensions** — Sync compares IDs, including disabled extensions. It preserves existing versions, channels and enablement. A new install uses a compatible stable Marketplace version and may be enabled even if the source copy is disabled.

Review extension IDs before confirming. The local VS Code CLI handles changes. Local VSIX files and extensions of unknown origin require manual installation. Sync protects built-ins, shared extensions and Profile Combination itself. If a removal could break dependencies or remove unapproved extension pack members, sync waits for you to resolve the issue.

### Extensions applied to all profiles

The **Managed globally by VS Code** list shows each shared extension once. Expand it to see the IDs. VS Code provides these extensions to every profile, even when **Extensions** is off for a source. Profile Combination never installs or removes a globally managed ID.

In **Manage**, you can see which extensions a profile owns, inherits or gets globally. While an extension is global, the profile remembers any previously confirmed personal requirement. When sharing ends, review any missing, extra or uncertain copies. Choose **Reinstall** to restore a missing extension the profile previously owned. If sharing was the only reason a profile had it, sync won't reinstall it there.

An ID in `profileCombination.exclude.extensions` cannot be global. Remove the exclusion or turn off sharing in VS Code. **Validate Configuration** points to the exact entry. A previous installation record or an old recovery point is safe to keep. Recovery skips an old exclusion while the extension is global.

## Validate configuration

Run **Profile Combination: Validate Configuration** to check every local profile, including Default and profiles without sources. This read-only check uses unsaved user settings in the current window and reads other files from disk. It leaves management drafts and pending sync choices alone.

| Result                  | What to check                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Configuration error** | Malformed JSONC, duplicate keys or IDs, broken recovery data, missing sources, circular inheritance or an exclusion for a global extension. |
| **Warning**             | Misspelled `profileCombination.*` keys or merge rules outside Default.                                                                      |
| **Sync blocker**        | Unsaved settings, unresolved conflicts on specific items or an unavailable CLI needed to change extensions.                                 |

Choose **Show Problems** when available and click a diagnostic to jump to its field. **Show Report** opens the full list in the **Profile Combination** Output channel, including issues without a file location. Editing a checked file clears stale results. Run the command again after making corrections.

Ordinary settings receive a JSONC structure check. VS Code and the extension that owns a setting handle its name and value. An exclusion can be valid even if nothing currently matches it.

## Restore one or more profiles

1. Run **Profile Combination: Restore Profiles…** at any time. No profiles are selected initially. Check the profiles whose edits you want to undo. For one profile, you can also click **Preview restore** in **Manage**.
2. Review the current and restored values, sources, exclusions and extension changes. This restores the complete definition, including changes unrelated to any conflict. If a profile previously served only as a source, restoration may apply inherited content for the first time.
3. If any selected profile fails a check, fix the issue and refresh, or deselect that profile. Check the names and change counts in the confirmation dialog and choose **Restore selected profiles**. Other profiles keep their edits. Recovery never starts a sync.

### How far back can I go?

There is one recovery point per participating profile with independent settings. It holds the latest successfully confirmed **profile definition** — sources, exclusions and local choices before inheritance. If you confirmed a local font size of `16`, then edited it to `18`, recovery restores `16`. Once you confirm the override of `18` in a successful sync, that becomes the new recovery point.

Recovery recomputes the **resolved profile** using each source's latest confirmed definition, current merge rules and current Default values. Inherited values can differ from the earlier file. The preview flags a different result. Default and profiles sharing its settings have no recovery point.

## Recovery and privacy

Check **Source only** changes during sync. Even if Work only takes extensions from Base, confirming a change to Base's font size from `14` to `18` can replace Base's recovery point. Work's font size stays the same.

**Anyone with your `settings.json` can read the recovery data.** Each participating profile with independent settings stores its definition and comparison fingerprints in `profileCombination.state`. It uses compression and Base64 encoding. It can include previous values, even for settings you deleted or individually excluded from [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync).

Review this data before sharing a profile. Add `profileCombination.state` to `settingsSync.ignoredSettings` to keep it out of account sync. Otherwise, another device can use the synced state in its next manual comparison. Profile identity bindings stay local.

## If sync or recovery stops

Sync checks all participating profiles before the first write. A missing source, an invalid global rule or a problem whose scope is unclear blocks the whole sync. Validation also reports problems confined to unrelated profiles. Those can be fixed separately.

If a write or extension operation fails, the batch stops immediately. Check **Completed**, **Failed** and **Not run** in the results. Completed changes stay in place, including successful extension installs. An unfinished profile keeps its previous complete recovery point. Fix the problem and preview again to compare the actual state.

## Troubleshooting

- **A profile is unavailable.** Check for duplicate names and custom IDs. The exact name `Default` is reserved. If you recreated a source, verify its identity in **Manage** before using **Review binding**.
- **The preview is out of date.** Save open user settings, then click **Refresh** to reload and discard pending choices. Switch between **Manage** and **Sync all** within the page to keep your review in progress. Opening **Restore** starts a separate review.
- **An extension change is blocked.** Check the reason beside its ID. You may need to install a local VSIX manually or keep a dependency required by another extension. Refresh after making changes in VS Code.
- **VS Code data could not be verified.** Profile discovery depends on the local VS Code directory layout. Use **Show Report** to identify the unavailable resource. [Report a problem](https://github.com/inaku-Gyan/profile-combination/issues) with your OS, VS Code version and a sanitized example. Omit private values and `profileCombination.state`.
