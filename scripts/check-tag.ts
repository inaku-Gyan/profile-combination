import manifest from "../package.json" with { type: "json" };

export function matchesReleaseTag(tag: string, version: string): boolean {
  return /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag) && tag === `v${version}`;
}

if (import.meta.main) {
  const tag = process.argv[2] ?? "";
  if (!matchesReleaseTag(tag, manifest.version)) {
    console.error(
      `Expected vMAJOR.MINOR.PATCH matching package.json (${manifest.version}), got "${tag}".`,
    );
    process.exitCode = 1;
  }
}
