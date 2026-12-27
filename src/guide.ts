import { join } from "node:path";
import { extensionId } from "./config.js";
import { requestRoot } from "./cli.js";

export const guideScheme = "profile-combination-guide";

const shellQuote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const psQuote = (s: string) => "'" + s.replaceAll("'", "''") + "'";
function block(language: string, code: string) {
  return ["```" + language, code, "```"].join("\n");
}

export function guide(
  storage: string,
  user: string,
  scheme: string,
  windows = process.platform === "win32",
) {
  const root = requestRoot(storage);
  const url = scheme + "://" + extensionId + "/request/";
  const winRoot = windows
    ? psQuote(root)
    : "Join-Path $env:APPDATA 'Code\\User\\globalStorage\\" + extensionId + "\\cli\\v1'";
  const ps = `$ErrorActionPreference = 'Stop'
$root = ${winRoot}
$id = [guid]::NewGuid().ToString()
$dir = Join-Path $root $id
[void][IO.Directory]::CreateDirectory($dir)
[IO.File]::WriteAllText((Join-Path $dir 'request.json'), '{"op":"validate"}')
Write-Output $dir
code --open-url "${url}$id"
$result = Join-Path $dir 'response.json'
for ($i = 0; $i -lt 120; $i++) {
  if (Test-Path -LiteralPath $result) { break }
  Start-Sleep -Milliseconds 500
}
if (!(Test-Path -LiteralPath $result)) { throw "Check the original request in $dir" }
Get-Content -Raw -Encoding UTF8 -LiteralPath $result`;
  const unixRoot = windows
    ? `case "$(uname)" in
    Darwin) root="$HOME/Library/Application Support/Code/User/globalStorage/${extensionId}/cli/v1" ;;
    *) root="\${XDG_CONFIG_HOME:-$HOME/.config}/Code/User/globalStorage/${extensionId}/cli/v1" ;;
  esac`
    : "root=" + shellQuote(root);
  const wslRoot = windows
    ? "root=$(wslpath -u " + shellQuote(root) + ")"
    : `winroot=$(powershell.exe -NoProfile -NonInteractive -Command '[Console]::Write($env:APPDATA)')
  root="$(wslpath -u "$winroot")/Code/User/globalStorage/${extensionId}/cli/v1"`;
  function shell(wsl: boolean) {
    return `(
  set -eu
  umask 077
  ${wsl ? wslRoot : unixRoot}
  mkdir -p "$root"
  if [ -r /proc/sys/kernel/random/uuid ]; then
    id=$(cat /proc/sys/kernel/random/uuid)
  else
    id=$(uuidgen | tr '[:upper:]' '[:lower:]')
  fi
  dir="$root/$id"
  mkdir "$dir"
  printf '%s\\n' '{"op":"validate"}' > "$dir/request.json"
  printf '%s\\n' "$dir" >&2
  ${wsl ? `powershell.exe -NoProfile -NonInteractive -Command "code --open-url '${url}$id'"` : `code --open-url "${url}$id"`}
  i=0
  until [ -f "$dir/response.json" ]; do
    i=$((i+1))
    if [ "$i" -gt 60 ]; then echo "Check $dir before retrying" >&2; exit 1; fi
    sleep 1
  done
  cat "$dir/response.json"
)`;
  }
  return [
    "# Profile Combination CLI guide",
    "Run one of the scripts below on the desktop that hosts VS Code. It opens or focuses VS Code and sends a request to Profile Combination. Enable the extension in the receiving window. VS Code may ask you to trust the link.",
    "**Start with `validate`.** It reads the configuration. Both `apply` and `import` can immediately change every managed target on this desktop, including closed profiles. For an interactive preview, open **Profile Combination: Manage Profiles** instead.",
    "## Find the right file",
    "Use the paths for this desktop. Read the registry to locate the profile you want to edit.",
    block(
      "text",
      [
        "Profile registry (read only)",
        join(user, "globalStorage", "storage.json"),
        "",
        "Ordinary profile settings",
        join(user, "profiles", "<location>", "settings.json"),
        "",
        "Default settings and global rules",
        join(user, "settings.json"),
        "",
        "Request directory",
        root,
      ].join("\n"),
    ),
    "Match the exact profile name in `userDataProfiles` in the registry. Use its `location` to find the profile folder. If the match is ambiguous or `useDefaultFlags.settings` is true, stop. A target needs independent settings. Leave the registry and native extension lists untouched.",
    "Edit only the local user `settings.json`. Preserve JSONC comments, unrelated keys and `profileCombination.state`. Save pending editor changes before editing on disk. Workspace and remote settings are outside the operation. Ordinary profiles without a definition or state are skipped.",
    "## Define inheritance",
    'Default is already a read-only source. To inherit its settings, add `{"builtin":"default","settings":true,"extensions":false}` to the target’s `profileCombination.sources`.',
    "In Default, `profileCombination.global.settings` holds `ignore` and `mergeRules`. Use `profileCombination.global.extensions` for extension ignores. These rules also apply to profiles that have no link to Default.",
    "For a separate base, merge these keys into an ordinary profile. A root contributes its current settings and installed extensions directly. It can have an ID and ignore rules. Leave out sources, overrides, install requirements and removals.",
    block(
      "json",
      JSON.stringify(
        { "profileCombination.root": true, "profileCombination.id": "base", "editor.fontSize": 14 },
        null,
        2,
      ),
    ),
    "In a different profile, use this definition to inherit settings from `base` and keep two-space tabs. A target can itself supply other targets.",
    block(
      "json",
      JSON.stringify(
        {
          "profileCombination.sources": [{ id: "base", settings: true, extensions: false }],
          "profileCombination.settings": {
            override: { "editor.tabSize": 2 },
            ignore: ["editor.minimap.enabled"],
          },
        },
        null,
        2,
      ),
    ),
    "Each source needs one reference (`id`, exact `profile` name or `builtin`) and both resource switches. Enable at least one. Each switch affects only that source. Later explicit values win, then local overrides. An empty `sources` array declares a standalone target.",
    'Use `settings.override` for local values and `extensions.install` for personal extension requirements. In either resource, `remove` blocks inheritance and requests removal on apply. `ignore` leaves the item alone. Keep these lists disjoint. For independently merged keys use literal path arrays such as `["files.exclude", "**/dist"]`.',
    "## Choose one operation",
    "The scripts send `validate` by default. To change operations, replace the JSON literal in the script before running it. Each request needs a fresh lowercase UUID v4 and a UTF-8 `request.json` of at most 4 KiB. Only `apply` and `import` accept the optional boolean `force`.",
    block("json", '{"op":"validate"}'),
    "Check saved files and unsaved settings visible in the receiving window. Validation checks readiness to apply. A local edit that blocks apply may be exactly what you want to import.",
    block("json", '{"op":"apply"}'),
    "After changing a definition or a root, apply to update target settings. Apply can uninstall extensions after safety checks. Install missing extensions manually.",
    block("json", '{"op":"import"}'),
    "Import before the first apply on a populated target, or after editing its settings or installed extensions. On first import, undeclared items matching a source follow it. Other local items become personal requirements. Import updates definitions and comparison data. Apply separately to update descendants.",
    '**Force affects every managed target.** Use only when explicitly intended. Adding `"force": true` to apply discards unimported edits. With import it can pin stale inherited values as overrides even on another branch. Neither operation bypasses configuration or extension safeguards. There is no rollback. The readable Base64 baseline may sync across devices even when individual settings are excluded.',
    "## Windows PowerShell",
    block("powershell", ps),
    "## macOS or Linux",
    block("sh", shell(false)),
    "## WSL to the Windows desktop",
    "Run this in WSL with `powershell.exe` available and `code` on the Windows PATH. It manages Windows profiles. For SSH and containers, run the desktop script in a local terminal.",
    block("sh", shell(true)),
    "## Read the result",
    "Read `response.json` in the printed directory. Match `id` to the directory name and check `status`. The launcher can exit before the operation finishes.",
    [
      "| Status | What to check |",
      "| --- | --- |",
      "| `ok` | For validation, read `checked` and `findings`, which can include warnings. For writes, inspect `results`, `warnings` and any `missing` extensions. |",
      "| `invalid` or `blocked` | Read `findings` and `message` when present. Fix the reported problem before trying again. No profiles were written. |",
      "| `conflict` | Inspect `conflicts` for the profile path and item. Resolve in the files or Manage Profiles. No profiles were written. |",
      "| `partial` or `failed` | Check `message` and any `results` for completed, failed and skipped steps. Verify the actual files and installations before retrying. |",
    ].join("\n"),
    "**If the script times out, check the original directory.** An `accepted` file marks a claimed request. Never replay a write automatically when the outcome is unknown. Unclaimed requests expire after five minutes. Completed requests are eligible for cleanup after 24 hours.",
  ].join("\n\n");
}
