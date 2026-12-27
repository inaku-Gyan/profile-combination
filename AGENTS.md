# Profile Combination

## Project decisions

- Read [the design specification](docs/design.md) before changing profile behavior. It distinguishes
  agreed behavior from gaps in the current build.
- When resuming a documented iteration, check the state at the top of its
  `docs/iterations/<topic>/plan.md` and the open decisions in the adjacent `discussion.md`.
  Leave archived iterations closed.
- Write public documentation, Marketplace copy and extension messages in English. Keep design and
  iteration records in Chinese.

## Development

- Use the Vite+ shims and the project's pinned pnpm. On a fresh checkout, run
  `pnpm install --frozen-lockfile`. See [Development](CONTRIBUTING.md#development) for debugging and packaging.
- Target the desktop extension host specified by `engines.vscode`. The Node.js version used for
  development is newer than the runtime in the oldest supported host. Keep `vscode` external to
  the bundle and test host integrations against the minimum version.
- Run `pnpm check` and `pnpm test` for code changes. For activation, VS Code API or bundle changes,
  also run `pnpm test:extension` (on headless Linux, `xvfb-run -a pnpm test:extension`).
- Use synthetic profile data. Keep user data and installed extensions isolated from personal VS Code
  installations, including in any CLI subprocesses launched by tests.

## Releases

Pushing a version tag starts a public Marketplace and GitHub release. For local verification use
`pnpm package`. Follow [the release procedure](CONTRIBUTING.md#publish-a-release) when asked to publish.
