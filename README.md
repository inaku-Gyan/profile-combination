# Profile Combination

Profile Combination is a desktop VS Code extension under development for merging profiles and inheriting settings across profiles.

**The first build provides a self-check.** It does not read or change your profiles. Merging and inheritance are still in development.

## Try the extension

1. In VS Code 1.100 or later, open the Extensions view and choose **Install from VSIX...** from the **…** menu.
2. Select `profile-combination-<version>.vsix` from a release or a [local build](#develop-locally).
3. Open the Command Palette and run **Profile Combination: Self Check**. A notification shows the running VS Code version. You can run the command without opening a folder.

## Develop locally

Install [Vite+](https://viteplus.dev/guide/) and run these commands from the repository root. The project pins Node.js 26.15.1, pnpm 12.31.0 and Vite+ 1.12.0.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

Open the repository in VS Code and press **F5**. The launch task builds the extension and opens an Extension Development Host. Set a breakpoint in `src/extension.ts` and run the self-check in the new window.

For repeated edits, run `pnpm watch` in a separate terminal. After each rebuild, run **Developer: Reload Window** in the development host to load the changes.

| Command               | Purpose                                                            |
| --------------------- | ------------------------------------------------------------------ |
| `pnpm fmt`            | Format the project with Oxfmt.                                     |
| `pnpm check`          | Check formatting, lint rules and TypeScript types.                 |
| `pnpm build`          | Build `dist/extension.cjs` and its source map with `vp pack`.      |
| `pnpm watch`          | Rebuild when source files change.                                  |
| `pnpm test`           | Run the Vitest unit tests.                                         |
| `pnpm test:extension` | Build and test activation in an isolated VS Code 1.100.0 instance. |
| `pnpm package`        | Build a versioned VSIX in the repository root without source maps. |

The first extension test downloads VS Code. The test installation and its user data stay in `.vscode-test/`. On headless Linux, install Xvfb and run `xvfb-run -a pnpm test:extension`.

## Continuous integration

[CI](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. It installs dependencies from the lockfile, runs the static checks and both test suites, packages the extension, and verifies the archive and its entry point.

## Publish a release

### Set up Marketplace access

In [Marketplace publisher management](https://marketplace.visualstudio.com/manage/publishers/), select `inaku-Gyan` and verify the [Trusted Publishing policy](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace) for `inaku-Gyan.profile-combination` against these settings.

| Field            | Value                 |
| ---------------- | --------------------- |
| Repository owner | `inaku-Gyan`          |
| Repository       | `profile-combination` |
| Workflow         | `release.yml`         |
| Environment      | Leave blank           |

The publishing job requests a short-lived OIDC token. No personal access token is required. For a private repository, complete the first token exchange within 48 hours of creating the policy. Limit who can push release tags.

### Publish a version

1. Update `version` in `package.json`, commit the change and push the commit.
2. Run `pnpm check:tag v1.2.3`, replacing the example with the intended tag. The part after `v` must match the committed version exactly. Use three numeric components without extra leading zeros, prerelease suffixes or build metadata.
3. When ready to publish, create and push the tag on that commit with `git tag v1.2.3` and `git push origin v1.2.3`, using the same version as above.

Pushing a new tag starts [Release](.github/workflows/release.yml). It validates the tag and calls CI. After the VS Code Marketplace accepts the verified VSIX, the workflow creates a GitHub Release with generated notes and attaches the same file.

If only the GitHub Release job fails, check for an incomplete draft or partially uploaded asset first. Resolve any draft conflict, then choose **Re-run failed jobs** on the original run to reuse the package without uploading it to the Marketplace again.
