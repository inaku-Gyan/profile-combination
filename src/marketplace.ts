import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, lstat, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { check, isExtension, object } from "./config.js";
import {
  cliEnvironment,
  galleryConnectMs,
  galleryNetworkArgs,
  installArguments,
  inventory,
} from "./extensions.js";
import { verifySharedPackage } from "./packageCheck.js";
import { readOptional } from "./profiles.js";
import type { Probe } from "./requirements.js";

const exec = promisify(execFile);

export async function builtinIds(appRoot: string) {
  const dir = join(appRoot, "extensions");
  const ids = new Set<string>();
  if (!existsSync(dir)) return ids;
  await Promise.all(
    (await readdir(dir, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map(async (d) => {
        const text = await readOptional(join(dir, d.name, "package.json"));
        if (!text) return;
        const m: unknown = JSON.parse(text);
        if (object(m) && typeof m.publisher === "string" && typeof m.name === "string")
          ids.add((m.publisher + "." + m.name).toLowerCase());
      }),
  );
  return ids;
}

async function replacements(appRoot: string, signal?: AbortSignal) {
  const product: unknown = JSON.parse((await readOptional(join(appRoot, "product.json"))) ?? "{}");
  check(
    object(product) && object(product.extensionsGallery),
    "Cannot identify the desktop Marketplace.",
  );
  const url = product.extensionsGallery.controlUrl;
  check(
    typeof url === "string" && new URL(url).protocol === "https:",
    "Cannot verify Marketplace replacement policies.",
  );
  // Match the CLI connection policy for this request only. Never change
  // the shared extension host's networking defaults.
  const timeout = AbortSignal.timeout(20000);
  const options = {
    autoSelectFamilyAttemptTimeout: galleryConnectMs,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(url, options, resolve).on("error", reject);
  });
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    check(bytes <= 4 * 1024 * 1024, "Oversized Marketplace control manifest.");
    chunks.push(chunk);
  }
  check(
    response.statusCode === 200 && response.complete,
    "Cannot verify Marketplace replacements.",
  );
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  check(object(data) && object(data.deprecated), "Invalid Marketplace control manifest.");
  return new Set(
    Object.entries(data.deprecated)
      .filter(
        ([, value]) =>
          object(value) &&
          (value.disallowInstall || (object(value.extension) && value.extension.autoMigrate)),
      )
      .map(([key]) => key.toLowerCase()),
  );
}

export function desktopProbe(
  dir: string,
  appRoot: string,
  executable: string,
  signal?: AbortSignal,
): Probe {
  let control: Promise<Set<string>> | undefined;
  return async (id) => {
    signal?.throwIfAborted();
    check(isExtension(id), "Invalid Marketplace ID.");
    check(
      !process.env.VSCODE_PORTABLE && !existsSync(join(dirname(executable), "data")),
      "Cannot isolate Marketplace checks in portable mode.",
    );
    control ??= replacements(appRoot, signal);
    const blocked = await control.catch(() => {
      signal?.throwIfAborted();
      throw new Error(
        "Cannot verify the Marketplace control list. Check your connection and try again.",
      );
    });
    check(
      !blocked.has(id),
      "Marketplace installation blocked or redirected. Review the declared extension ID.",
    );
    signal?.throwIfAborted();
    const temp = await mkdtemp(join(tmpdir(), "profile-combination-probe-"));
    try {
      const data = join(temp, "data"),
        user = join(data, "User"),
        target = join(user, "profiles", "probe");
      const isolated = join(temp, "extensions");
      await mkdir(join(user, "globalStorage"), { recursive: true });
      await mkdir(target, { recursive: true });
      await mkdir(isolated);
      await writeFile(
        join(user, "globalStorage", "storage.json"),
        JSON.stringify({ userDataProfiles: [{ name: "Probe", location: "probe" }] }),
      );
      for (const path of [target, isolated]) await writeFile(join(path, "extensions.json"), "[]");
      const home = join(temp, "home");
      await mkdir(home);
      const args = [
        ...galleryNetworkArgs,
        join(appRoot, "out", "cli.js"),
        "--user-data-dir=" + data,
        "--extensions-dir=" + isolated,
        "--profile=Probe",
        "--locale=en",
        "--disable-telemetry",
        "--verbose",
        ...installArguments(id),
      ];
      signal?.throwIfAborted();
      const { stdout, stderr } = await exec(executable, args, {
        signal,
        cwd: temp,
        env: {
          ...cliEnvironment(),
          HOME: home,
          USERPROFILE: home,
          APPDATA: home,
          LOCALAPPDATA: home,
          XDG_CONFIG_HOME: home,
          XDG_DATA_HOME: home,
          XDG_CACHE_HOME: home,
          TMPDIR: temp,
          TMP: temp,
          TEMP: temp,
        },
        timeout: 120000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      }).catch((error: unknown) => {
        signal?.throwIfAborted();
        if (
          object(error) &&
          (error.killed ||
            (typeof error.stderr === "string" &&
              /\b(?:ETIMEDOUT|ESOCKETTIMEDOUT)\b/.test(error.stderr)))
        )
          throw new Error("Marketplace check timed out. Check your connection and preview again.");
        throw new Error(
          "No verified compatible Marketplace install. Check the ID, connection and VS Code version.",
        );
      });
      const global = await inventory(isolated, isolated);
      const local = await inventory(isolated, target);
      check(
        global?.size === 0,
        "VS Code would install an extension globally. Manage it in VS Code first.",
      );
      const item = local?.get(id);
      check(
        item &&
          local?.size === 1 &&
          item.verified &&
          item.uuid &&
          item.folder &&
          item.origin === "gallery",
        "Unexpected Marketplace ID, side effects or missing manifest.",
      );
      if (item.pack.length || item.requires.length)
        check(
          (stdout + stderr).includes(
            "Installing the extension without checking dependencies and pack",
          ),
          "Cannot limit automatic dependencies on this desktop version.",
        );
      const existing = join(dir, item.folder);
      const present = await lstat(existing).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return;
        throw e;
      });
      if (present) await verifySharedPackage(existing, join(isolated, item.folder), item, signal);
      return item;
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  };
}
