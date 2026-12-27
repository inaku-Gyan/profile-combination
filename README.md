# Profile Combination

Combine settings and installed extensions from several local [VS Code profiles](https://code.visualstudio.com/docs/configure/profiles). For example, use the editor settings from **Base**, add the tools from **Python**, and keep a different font size in **Work**. Review the result before changing any profile.

Profile Combination runs on desktop VS Code 1.100 or later. Sync is manual. Opening a window, editing a source or saving a configuration never starts a sync.

## Try it

1. For this development build, install a [locally built VSIX](#development) with **Extensions: Install from VSIX...**.
2. In VS Code's Profiles editor, create an ordinary profile called **Base**. Set a user preference such as font size. Create another profile called **Work** with its own settings.
3. Run **Profile Combination: Manage Profiles**. Select **Work**, add **Base** as a source, select **Settings** and clear **Extensions**. Choose **Save configuration**.
4. Run **Profile Combination: Validate Configuration**. Address any reported errors, then open **Sync preview** or run **Profile Combination: Sync Profiles**. All configured targets start selected. You can include closed profiles or narrow the selection. Check the local profile names, source values and any skipped items.
5. Resolve outstanding choices, then select **Apply changes** and confirm once. Cancel to leave profiles and comparison data untouched. A configuration you explicitly saved in step 3 remains saved.
6. Change Base's font size, run **Sync Profiles** again and choose **Inherit** for Work. Choose **Override** instead to keep Work's current value.

Save open user settings editors before reviewing. If you edit JSON while the panel is open, choose **Refresh** to reload it and discard pending review choices.

## Validate configuration

Run **Profile Combination: Validate Configuration** from the Command Palette to check Default and every ordinary local profile, including closed profiles and profiles without sources. The command uses unsaved user `settings.json` edits in this window and reads other files from disk. Save changes in the management page first if you want to include those changes.

| Result              | Example                                                                                                | What to do                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Configuration error | Malformed JSONC, a damaged recovery point, duplicate IDs, a missing source or an inheritance cycle     | Correct the file or update the reference in **Manage Profiles**.                                  |
| Warning             | A misspelled `profileCombination.*` key or `mergeRules` in a regular profile                           | Check the spelling or move the setting to the appropriate profile.                                |
| Sync blocker        | An unsaved file, direct edits along one inheritance path or an unavailable CLI required for an install | Save the file, review the conflict in **Sync Profiles** or check your local VS Code installation. |

The notification summarizes the results. Choose **Show Problems** to jump to a field or **Show Report** to see the full list in the **Profile Combination** Output channel, including issues that have no file location. Editing a checked file clears the previous diagnostics. Run the command again to recheck.

Validation is read-only. It leaves your settings, local bindings, recovery points, installed extensions and pending sync choices untouched. Ordinary VS Code settings are checked for JSONC structure only. Unused exclusions and routine changes awaiting a sync decision are valid. Sync performs its own checks before applying changes.

## What gets merged

Each source contributes settings, extensions or both. Later explicit values take priority. Sources may inherit from other profiles. A common ancestor contributes once per resource. An exclusion in a later branch can remove an earlier contribution. A subsequent explicit value can bring it back.

On first sync, expand **New** to inspect source-only items, which default to inheritance. Target-only items and identical values stay local. Only settings with different values on both sides need a choice. Brand-new items from a newly added source also support batch inheritance.

For subsequent edits, make a choice for each changed item. Review parents first. A parent decision updates dependent previews and clears only choices whose inputs changed.

| Choice               | Effect on the selected target                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Inherit**          | Use the merged source value or installation. If an inherited item has lost its last source, accept its removal. |
| **Override**         | Keep the current setting or installed extension as a local item.                                                |
| **Delete & exclude** | Remove the item and record an exclusion to keep it out of subsequent merges.                                    |

Expand **Unchanged** to review existing decisions or restore inheritance. Removing the last source, including removing the sources key from a valid file, offers to clean up previously inherited items. A missing source, broken file, changed identity or circular reference pauses affected targets.

### Extensions

The preview compares installed IDs, including disabled extensions. Versions, release channels and enablement stay as they are. A newly installed extension may be enabled even when it was disabled in a source.

Only confirmed Marketplace items are eligible for automatic installation after approval. The local VS Code CLI selects a compatible stable version. Review the full IDs before confirming. Install local VSIX files and extensions with an unknown origin yourself. The extension checks dependencies and nested extension packs before uninstalling anything. It protects shared items, built-ins, itself and any pack members you did not agree to remove.

### Scope

- The built-in Default profile can be a source. Targets need independent settings. If a target shares extensions with Default, only its independent settings can be merged.
- Known application-wide settings and items applied to all profiles are skipped. Ordinary settings are processed as raw JSONC values, including settings from extensions missing in the current window.
- Keyboard shortcuts, snippets, tasks, prompts, MCP servers, language models, UI state and private extension data are outside this version's scope.
- In a remote window the local UI host operates on the desktop machine. Remote extensions and workspace settings do not control the operation. If the local registry, installation directory or CLI cannot be verified, affected operations are unavailable.
- Profile discovery relies on VS Code's internal on-disk layout. The extension reads registration and extension manifests and never edits them directly. VS Code manages extension changes.

## Configure in JSON

Use **Open JSON** in the management page or edit the profile's user `settings.json`. The graphical editor and JSON use the same configuration. To give **Base** a stable, optional reference across renames, add this setting to Base.

```json
{
  "profileCombination.id": "base"
}
```

In Work, use the built-in settings, overlay Base's settings, and get installed extensions from Python.

```json
{
  "profileCombination.sources": [
    { "builtin": "default", "settings": true, "extensions": false },
    { "id": "base", "settings": true, "extensions": false },
    { "profile": "Python", "settings": false, "extensions": true }
  ],
  "profileCombination.exclude": {
    "settings": [
      "editor.fontSize",
      ["files.exclude", "**/*.js"],
      ["[python]", "editor.formatOnSave"]
    ],
    "extensions": ["example.unwanted"]
  }
}
```

Choose exactly one reference per source. `builtin` selects the built-in profile, `id` uses the custom setting, and `profile` matches an ordinary display name exactly. A missing reference never falls back to another form. Keep custom IDs unique when copying profiles. If you recreate a source under the same name, verify its identity using **Review binding**.

The extension CLI resolves names case-sensitively. The exact name `Default` is reserved even in a translated interface. Rename duplicate ordinary profiles in VS Code before using them. A lowercase `default` is a distinct name. A custom ID cannot bypass these checks.

### Merge rules

Edit the application-wide `profileCombination.mergeRules` in Default's user settings. The following example uses a hypothetical extension setting called `example.options`.

```json
{
  "profileCombination.mergeRules": {
    "files.exclude": "shallow",
    "example.options": {
      "strategy": "deep",
      "children": {
        "runner": "replace",
        "ui.palette": "shallow"
      }
    }
  }
}
```

- `replace` keeps the whole value together. This is the fallback for unknown settings.
- `shallow` merges direct properties. File patterns, save actions and terminal profiles use it by default. A named terminal's program and arguments stay together.
- `deep` merges objects recursively. Workbench colors use it by default.

Arrays, scalar values, type changes and explicit `null` replace the whole value. Dots in a property such as `ui.palette` are literal. Language blocks such as `[javascript]` and `[typescript][javascript]` stay separate.

## Recovery and privacy

If both an ancestor and a descendant have been edited directly, the entire sync stops, even when the edits affect different resources. **Restore definitions** lets you choose which conflicting profiles to restore. Review the recalculated values, sources, exclusions and extension changes before confirming.

A **profile definition** records local choices and values before inheritance. The **resolved profile** is the computed user settings and installation list. Recovery recomputes from each layer's latest confirmed definition, the current global rules and the current contents of Default. The result can differ from an earlier file. Recovery does not start another sync. If a recovery prerequisite fails, for example a local VSIX is unavailable, address the issue before retrying.

Each participating ordinary profile with independent settings may receive a `profileCombination.state` entry. The preview identifies sources that will only receive this metadata. It contains one recovery definition and comparison fingerprints. Only confirmed successes advance the comparison. After a partial failure, run sync again to review outstanding changes.

**The state is compressed and Base64-encoded. Anyone who can read it can recover stored values.** It can contain previous local settings, including values you removed or excluded separately from [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync). Check for sensitive data before syncing or sharing a profile. To keep the state out of account sync, add `profileCombination.state` to `settingsSync.ignoredSettings`. Synced state is used on the next manual comparison. Native ID bindings stay local.

## Development

Install [Vite+](https://viteplus.dev/guide/) and run these commands from the repository root. The project pins Node.js 26.15.1, pnpm 12.31.0 and Vite+ 1.12.0.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

Open the repository in VS Code and press **F5**. The launch task builds the extension and opens an Extension Development Host with separate user data and extensions under `.vscode-test/development/`. Set a breakpoint in `src/extension.ts` and run **Profile Combination: Validate Configuration** in the new window.

For repeated edits, run `pnpm watch` in a separate terminal. After each rebuild, run **Developer: Reload Window** in the development host to load the changes.

| Command               | Purpose                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| `pnpm fmt`            | Format the project with Oxfmt.                                                        |
| `pnpm check`          | Check formatting, lint rules and TypeScript types.                                    |
| `pnpm build`          | Build the host, Webview and their source maps with `vp pack`.                         |
| `pnpm watch`          | Rebuild when source files change.                                                     |
| `pnpm test`           | Run the Vitest unit tests.                                                            |
| `pnpm test:extension` | Test activation, diagnostics, sync, recovery and the CLI in isolated VS Code 1.100.0. |
| `pnpm package`        | Build a versioned VSIX in the repository root without source maps.                    |

The first extension test downloads VS Code. The test installation and its user data stay in `.vscode-test/`. On headless Linux, install Xvfb and run `xvfb-run -a pnpm test:extension`.

### Continuous integration

[CI](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. It installs dependencies from the lockfile, runs the static checks and both test suites, packages the extension, and verifies the archive, both entry points, stylesheet and notices.

### Publish a release

1. Update `version` in `package.json`, commit the change and push the commit.
2. Run `pnpm check:tag v1.2.3`, replacing the example with the intended tag. The part after `v` must match the committed version exactly. Use three numeric components without extra leading zeros, prerelease suffixes or build metadata.
3. When ready to publish, create and push the tag on that commit with `git tag v1.2.3` and `git push origin v1.2.3`, using the same version as above.

Pushing a new tag starts [Release](.github/workflows/release.yml). It validates the tag and calls CI. After the VS Code Marketplace accepts the verified VSIX, the workflow creates a GitHub Release with generated notes and attaches the same file.

If only the GitHub Release job fails, check for an incomplete draft or partially uploaded asset first. Resolve any draft conflict, then choose **Re-run failed jobs** on the original run to reuse the package without uploading it to the Marketplace again.
