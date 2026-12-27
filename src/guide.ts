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
    "Use the terminal on the desktop running this VS Code installation. The commands below start or focus VS Code. Install and enable Profile Combination in the receiving window. VS Code may ask you to trust the extension link before unattended use. The extension never changes trust settings.",
    "## Edit a profile",
    "This desktop uses these paths. The registry maps each profile name to its location under the profiles directory. Read the registry and native extension lists without editing them.",
    block(
      "text",
      [
        join(user, "globalStorage", "storage.json"),
        join(user, "profiles", "<location>", "settings.json"),
        join(user, "settings.json"),
        root,
      ].join("\n"),
    ),
    "Edit the selected user settings.json as JSONC. Preserve comments, unrelated keys and the extension-managed profileCombination.state. Save all affected editors before writing. Workspace and remote settings have no effect. Unconfigured profiles are skipped.",
    "To use an existing ordinary profile as a source, add the root flag. It supplies current settings and installed extensions directly. A root cannot have sources, overrides, installs or removals.",
    block(
      "json",
      JSON.stringify(
        { "profileCombination.root": true, "profileCombination.id": "base", "editor.fontSize": 14 },
        null,
        2,
      ),
    ),
    "For a target, edit the definition. Each source specifies both switches and exactly one reference. Use id, profile for an exact name, or builtin with the value default. Later sources win. An empty sources array opts in a standalone target.",
    block(
      "json",
      JSON.stringify(
        {
          "profileCombination.sources": [{ id: "base", settings: true, extensions: false }],
          "profileCombination.settings": {
            override: { "editor.tabSize": 2 },
            ignore: ["editor.minimap.enabled"],
            remove: [],
          },
          "profileCombination.extensions": { install: [], ignore: [], remove: [] },
        },
        null,
        2,
      ),
    ),
    "Override and install declare personal requirements. Remove blocks inheritance and ignore leaves an item local. Use literal path arrays for independently merged child settings. Keep declarations disjoint. Default holds profileCombination.global.settings (ignore and mergeRules) and profileCombination.global.extensions (ignore).",
    "## Choose one operation",
    "Replace the JSON request in a script below. Use a fresh random UUID for every request. Each operation covers all managed profiles on the desktop.",
    block("json", '{"op":"validate"}'),
    "Validate reads saved files and visible unsaved settings. It reports errors, warnings and blockers without changing profiles.",
    block("json", '{"op":"apply"}'),
    "Apply definitions after editing them. This writes managed settings, may uninstall verified removals and lists missing extensions for manual installation.",
    block("json", '{"op":"import"}'),
    "Import existing settings first when adopting a populated target. Equal values follow the source. Other local values become overrides. Import again after editing current settings or installing or removing extensions. Import changes definitions and comparison data only. Run apply separately to update descendants.",
    '**Force affects every managed target.** Use only when explicitly intended. Adding `"force": true` to apply discards unimported edits. With import it can pin stale inherited values as overrides even on another branch. Neither operation bypasses configuration or extension safeguards. There is no rollback. The readable Base64 baseline may sync across devices even when individual settings are excluded.',
    "## Windows PowerShell",
    block("powershell", ps),
    "## macOS or Linux",
    block("sh", shell(false)),
    "## WSL to the Windows desktop",
    "Use Windows PowerShell and the Windows code launcher on PATH. This uses the Windows request directory. SSH and containers require a terminal on the desktop itself.",
    block("sh", shell(true)),
    "## Read the result",
    "The launcher exit code only describes delivery. Wait for response.json in the printed directory and check its id and status. For ok, read warnings and missing (profile and extension IDs). For invalid or blocked, inspect findings and message. For conflict, inspect conflicts by profile path and item. Correct the files or use Manage Profiles, then validate and retry. No profile writes occur on these preflight failures.",
    "For failed or partial, inspect results for completed, failed and skipped steps. Recheck actual settings and installations before doing more work. Unclaimed requests expire after five minutes. A file named accepted marks a claimed request. If the result is late or missing, check the original directory. Never replay an uncertain write automatically. Finished request files are eligible for cleanup after 24 hours.",
  ].join("\n\n");
}
