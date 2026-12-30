# Contributing to Profile Combination

For installation, see the [quick start](README.md). For configuration and troubleshooting, see the [user guide](docs/user-guide.md). To report a problem, include the VS Code version, operating system, steps to reproduce and the expected and actual results. Use fictional profile names and settings. Omit private paths and any legacy `profileCombination.state` field, which can contain earlier setting values.

## Development

Install [Vite+](https://viteplus.dev/guide/) and clone the repository. The project pins Node.js 26.15.1, pnpm 12.31.0 and Vite+ 1.12.0. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

Open the folder in VS Code and press **F5**. The **Run Profile Combination** configuration builds the extension and launches an Extension Development Host. Its user data and installed extensions live under `.vscode-test/development/`. Create sample profiles there and run **Profile Combination: Validate Configuration** to activate the extension. You can set breakpoints in `src/extension.ts`.

Run `pnpm watch` in another terminal for repeated builds. After a rebuild, run **Developer: Reload Window** in the development host. Use synthetic data and isolated directories for all tests, including any subprocesses that invoke the VS Code CLI.

### Build and test

| Command               | Purpose                                                                          |
| --------------------- | -------------------------------------------------------------------------------- |
| `pnpm fmt`            | Format files with Oxfmt.                                                         |
| `pnpm check`          | Check formatting, lint rules and TypeScript types.                               |
| `pnpm test`           | Run the unit tests with Vitest.                                                  |
| `pnpm build`          | Bundle the extension host and webview with source maps.                          |
| `pnpm test:extension` | Build and run the integration suite in an isolated VS Code 1.100.0 desktop host. |
| `pnpm package`        | Build a versioned VSIX in the repository root without source maps.               |

Run `pnpm check` and `pnpm test` for code changes. Run the host suite for changes to activation, the VS Code API integration or bundled assets. Its first run downloads the minimum supported VS Code version under `.vscode-test/`. On headless Linux, install Xvfb and use `xvfb-run -a pnpm test:extension`.

The development version of Node.js is newer than the runtime in VS Code 1.100. Keep host code compatible with the minimum version, leave `vscode` external and bundle runtime dependencies. The VSIX contains the host entry point, webview script, stylesheet, Codicons font, extension icon, manifest, README, license and third-party notices. The packaged README links to the user guide and screenshots on GitHub. Verify those files are on `main` before publishing.

[CI](.github/workflows/ci.yml) runs for pull requests and pushes to `main`. It installs locked dependencies, runs the checks and both test suites, packages the extension and compares the executable assets, stylesheet, font, icon and notices in the archive with the build.

### Extension icon

Edit [media/icon.svg](media/icon.svg) and export a transparent 256 × 256 PNG. With Inkscape, run `inkscape media/icon.svg --export-filename=media/icon.png`. Commit both files. The Marketplace, Extensions view, manager header and editor tab share the PNG. Refresh the [README screenshots](docs/images) when the header changes.

### Testing Marketplace changes

The default unit suite uses synthetic extension manifests and a simulated desktop CLI. On Linux x64, after `pnpm test:extension` has downloaded VS Code 1.100.0, run the optional live check with network access.

```sh
PROFILE_COMBINATION_LIVE_TEST=1 pnpm test tests/unit/marketplace.test.ts
```

It prepares an extension plan for one target, rechecks it before installing Remote SSH, verifies the installed package and members, applies again and clears the requirement. The test uses temporary user data and extension directories. The Marketplace can change the compatible version between requests. Inspect the returned plan or failure before rerunning.

### Testing the manager

Use **Profile Combination: Manage Profiles** in the isolated development host. Create three independent profiles. Use one as a root, make the second inherit its settings, then make the third inherit from the second. Change a setting in the root and refresh the manager.

1. In the middle profile’s **Settings** tab, open **Apply…**. Check both targets, cancel, and verify that their files are unchanged.
2. Choose **Apply to this profile only** from the arrow menu. Confirm the native settings diff. The middle profile should match. The main button should still offer to update its child.
3. Apply again and confirm the downstream preview. The main button should now be disabled.
4. Change the middle profile’s user setting directly. Refresh, use **Import…**, and check that only its local settings rules change. The child should still need an update.

Use **Validate Configuration** to check every managed profile. The host suite also exercises the native diff controls, diagnostics, the window profile marker and the desktop CLI used internally for extension changes.

## Publish a release

**Pushing a new version tag starts a public release.** Use `pnpm package` for local testing. The following steps are for maintainers publishing an approved version.

1. Set `version` in `package.json` to the intended release number. Commit the change, push it to `main` and check that CI passes on that commit.
2. From that commit, run `pnpm check:tag v1.2.3`, substituting the intended tag. The part after `v` must match the manifest exactly. Use three numeric components without extra leading zeros, prerelease suffixes or build metadata.
3. Verify the commit with `git log -1`. Create the matching tag with `git tag v1.2.3` and push only that tag with `git push origin v1.2.3`. Substitute the same version in both commands.
4. Follow the [Release workflow](.github/workflows/release.yml). It checks the tag and runs CI again to produce a verified VSIX. The Marketplace job publishes it through Trusted Publishing (OIDC). After the Marketplace accepts it, the GitHub job creates a release with generated notes and attaches that same VSIX.
5. Verify the version on the [Marketplace](https://marketplace.visualstudio.com/items?itemName=inaku-Gyan.profile-combination) and the downloadable VSIX on [GitHub Releases](https://github.com/inaku-Gyan/profile-combination/releases).

If only the GitHub Release job fails, check for an incomplete draft or a partially uploaded asset. Resolve any conflict, then select **Re-run failed jobs** on the original run. This reuses the verified VSIX and skips the successful Marketplace upload.
