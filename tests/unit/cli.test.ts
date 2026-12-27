import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { handleRequest, parseRequest, requestId, requestRoot } from "../../src/cli.js";
import { guide } from "../../src/guide.js";
import { operate } from "../../src/operation.js";
import { fixture, sources, root } from "./fixtures.js";

const invoke = promisify(execFile);
const id = randomUUID();
const link = {
  scheme: "vscode",
  authority: "inaku-gyan.profile-combination",
  path: "/request/" + id,
  query: "",
  fragment: "",
};
test("a URI only wakes the local client with one random directory ID", () => {
  expect(requestId(link, "vscode")).toBe(id);
  for (const extra of [
    { authority: "other" },
    { scheme: "https" },
    { query: "op=apply" },
    { fragment: "force" },
    ...[
      "/apply",
      "/request/../" + id,
      "/request/abc",
      link.path + "/apply",
      "/request/00000000-0000-0000-0000-000000000000",
    ].map((path) => ({ path })),
  ])
    expect(requestId({ ...link, ...extra }, "vscode")).toBeUndefined();
});
test.each([
  '{"op":"apply","force":true,"force":false}',
  '{"op":"validate","force":false}',
  '{"op":"apply","force":1}',
  '{"op":"import","profile":"R"}',
  '{"op":"remove"}',
  "{}",
  "null",
  "[]",
  '"apply"',
  '{"op":"apply",}',
])("strict request rejects %s", (text) => {
  expect(parseRequest(text)).toBeUndefined();
});

async function setup(text: string) {
  const f = await fixture({ R: { ...root, font: 14 }, W: sources("R") });
  const { storage } = f.env,
    dir = join(requestRoot(storage), id);
  await mkdir(dir, { recursive: true });
  const file = join(dir, "request.json"),
    reply = join(dir, "response.json");
  await writeFile(file, text);
  const run = vi.fn((cmd: Parameters<typeof operate>[1]) => operate(f.env, cmd));
  const handle = () => handleRequest(storage, id, run);
  return { f, storage, dir, file, reply, run, handle };
}
test("concurrent, repeated and late notifications cannot replay the operation", async () => {
  const { f, dir, handle, run, file, reply } = await setup('{"op":"apply"}');
  await Promise.all([handle(), handle(), handle()]);
  expect(JSON.parse(await readFile(reply, "utf8"))).toMatchObject({ id, status: "ok", checked: 3 });
  expect((await f.get("W")).font).toBe(14);
  await f.put("R", { ...root, font: 17 });
  await writeFile(file, '{"op":"apply","force":true}');
  await handle();
  expect(run).toHaveBeenCalledTimes(1);
  expect((await f.get("W")).font).toBe(14);
  expect(existsSync(join(dir, "accepted"))).toBe(true);
});
test("expired, oversized and previously claimed requests never run", async () => {
  const { handle, run, file, reply } = await setup('{"op":"apply"}');
  await utimes(file, 1, 1);
  await handle();
  expect(JSON.parse(await readFile(reply, "utf8")).status).toBe("invalid");
  const big = await setup('{"op":"apply"}' + " ".repeat(5000));
  await big.handle();
  expect(big.run).not.toHaveBeenCalled();
  const interrupted = await setup('{"op":"apply"}');
  await writeFile(join(interrupted.dir, "accepted"), "");
  await interrupted.handle();
  expect(interrupted.run).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});
test("old completed requests expire, while unknown directories are left alone", async () => {
  const { handle, storage, reply, dir, run } = await setup('{"op":"validate"}');
  await handle();
  await utimes(reply, 1, 1);
  const newId = randomUUID(),
    fresh = join(requestRoot(storage), newId);
  await mkdir(fresh);
  await writeFile(join(fresh, "request.json"), '{"op":"validate"}');
  const stray = join(requestRoot(storage), randomUUID());
  await mkdir(stray);
  await writeFile(join(stray, "response.json"), "");
  await utimes(join(stray, "response.json"), 1, 1);
  await handleRequest(storage, newId, run);
  expect(existsSync(dir)).toBe(false);
  expect(existsSync(join(stray, "response.json"))).toBe(true);
});
test("reject linked requests and directory traversal without interpreting path components", async () => {
  const { storage, dir, run } = await setup('{"op":"apply"}');
  const linked = randomUUID();
  await symlink(dir, join(requestRoot(storage), linked));
  for (const bad of [linked, "../" + id, "../v1/" + id]) await handleRequest(storage, bad, run);
  const next = randomUUID(),
    other = join(requestRoot(storage), next);
  await mkdir(other);
  await symlink(join(dir, "request.json"), join(other, "request.json"));
  await handleRequest(storage, next, run);
  expect(run).not.toHaveBeenCalled();
});
test("responses locate conflicts without exposing settings and allow a deliberate force import", async () => {
  const { f } = await setup('{"op":"validate"}');
  const call = (cmd: Parameters<typeof operate>[1]) => operate(f.env, cmd);
  expect(await call({ op: "validate" })).toMatchObject({ status: "ok", checked: 3 });
  await call({ op: "apply" });
  await f.put("W", { ...(await f.get("W")), font: "personal" });
  await f.put("R", { ...root, font: "private" });
  {
    const result = await call({ op: "import" });
    expect(result).toMatchObject({
      status: "conflict",
      conflicts: [{ profiles: ["R", "W"], item: ["font"] }],
    });
    expect(JSON.stringify(result)).not.toMatch(/private|personal/);
  }
  const result = await call({ op: "import", force: true });
  expect(result.status).toBe("ok");
  expect(result.warnings?.join()).toContain("all managed");
  expect((await f.get("W"))["profileCombination.settings"]).toEqual({
    override: { font: "personal" },
  });
});
test("report invalid inputs, missing extensions, blockers, failures and partial success separately", async () => {
  const f = await fixture({ R: root, A: { "profileCombination.source": [] }, T: sources("R") });
  expect((await operate(f.env, { op: "apply" })).status).toBe("invalid");
  await f.put("A", { ...sources(), "profileCombination.extensions": { install: ["test.local"] } });
  expect(
    (await operate(f.env, { op: "apply", preview: true })).plans?.[0]?.extensions,
  ).toMatchObject([{ id: "test.local", action: "install" }]);
  await f.put("A", {
    ...(await f.get("A")),
    "profileCombination.settings": { override: { x: 2 } },
  });
  await f.installed("T", ["test.local"]);
  await f.put("T", {
    ...(await f.get("T")),
    "profileCombination.extensions": { remove: ["test.local"] },
  });
  const cmd = { op: "apply" } as const;
  expect((await operate(f.env, cmd)).status).toBe("blocked");
  const env = {
    ...f.env,
    run: async () => {
      throw new Error("test failure");
    },
  };
  await f.installed("A", ["test.local"]);
  const result = await operate(env, cmd);
  expect(result.status).toBe("partial");
  expect(result.results?.map((r) => r.status)).toEqual(["completed", "failed", "notRun", "notRun"]);
  expect((await operate(env, cmd)).status).toBe("failed");
});
test("the generated Linux script quotes the real path and reads the response rather than the launcher exit code", async () => {
  const f = await fixture({});
  const storage = join(f.dir, "data with 'quotes'");
  const doc = guide(storage, f.user, "vscode", false);
  const script = doc.split("```sh\n")[1]!.split("```")[0]!;
  const stub = join(f.dir, "code");
  await writeFile(
    stub,
    `#!/bin/sh
set -eu
test "$1" = "--open-url"
dir="$ROOT/\${2##*/}"
test "$(cat "$dir/request.json")" = '{"op":"validate"}'
echo '{"status":"ok"}' > "$dir/response.json"`,
    { mode: 0o700 },
  );
  const { stdout } = await invoke("sh", ["-c", script], {
    env: { ...process.env, ROOT: requestRoot(storage), PATH: f.dir + ":" + process.env.PATH },
    timeout: 3000,
  });
  expect(JSON.parse(stdout)).toEqual({ status: "ok" });
  expect(doc).toMatch(/powershell.exe/);
  expect(doc).toContain("wslpath -u");
});
test.skipIf(!existsSync("/usr/bin/pwsh"))(
  "the generated PowerShell example calls a stand-in Windows launcher",
  // Allow for a cold PowerShell start. Let execFile stop the child before Vitest times out.
  { timeout: 20_000 },
  async () => {
    const f = await fixture({});
    const doc = guide(f.env.storage, f.user, "vscode", true);
    const script = doc.split("```powershell\n")[1]!.split("```")[0]!;
    const stub = `function Invoke-GuideTestLauncher {
  if ($args[0] -ne '--open-url' -or $args[1] -notmatch '/request/') { throw 'Bad URI' }
  $request = [IO.File]::ReadAllText((Join-Path $dir 'request.json'))
  if ($request -ne '{"op":"validate"}') { throw 'Bad request' }
  [IO.File]::WriteAllText((Join-Path $dir 'response.json'), '{"status":"ok"}')
}
# The test launcher writes synchronously. A wait means the guide missed the response.
function Stop-UnexpectedGuideWait {
  throw 'The guide did not find the response from the test launcher'
}
Set-Alias -Name code -Value Invoke-GuideTestLauncher
Set-Alias -Name Start-Sleep -Value Stop-UnexpectedGuideWait`;
    const { stdout } = await invoke(
      "/usr/bin/pwsh",
      ["-NoProfile", "-NonInteractive", "-Command", stub + "\n" + script],
      { timeout: 15_000 },
    );
    expect(stdout).toContain('{"status":"ok"}');
  },
);
test("the WSL guide uses the Windows request directory and forwards just the link to the desktop", async () => {
  const f = await fixture({});
  const storage = join(f.dir, "Windows user's data");
  const doc = guide(storage, f.user, "vscode", true);
  const script = doc.split("```sh\n")[2]!.split("```")[0]!;
  const launcher = `#!/bin/sh
set -eu
test "$1" = "-NoProfile"
test "$2" = "-NonInteractive"
test "$3" = "-Command"
id=$(basename "$4" | tr -d "'")
test "$4" = "code --open-url 'vscode://inaku-gyan.profile-combination/request/$id'"
dir="$ROOT/$id"
test "$(cat "$dir/request.json")" = '{"op":"validate"}'
echo '{"status":"ok"}' > "$dir/response.json"`;
  await writeFile(join(f.dir, "powershell.exe"), launcher, { mode: 0o700 });
  await writeFile(
    join(f.dir, "wslpath"),
    `#!/bin/sh
set -eu
test "$1" = "-u"
test "$2" = "$ROOT"
echo "$ROOT"`,
    { mode: 0o700 },
  );
  const { stdout } = await invoke("sh", ["-c", script], {
    env: { ...process.env, ROOT: requestRoot(storage), PATH: f.dir + ":" + process.env.PATH },
    timeout: 3000,
  });
  expect(JSON.parse(stdout)).toEqual({ status: "ok" });
});
