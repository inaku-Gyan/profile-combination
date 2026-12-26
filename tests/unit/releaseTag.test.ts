import { expect, test } from "vite-plus/test";
import { matchesReleaseTag } from "../../scripts/check-tag.js";

test.each(["0.0.1", "1.2.3", "10.20.300"])("accepts the exact release tag for %s", (version) => {
  expect(matchesReleaseTag(`v${version}`, version)).toBe(true);
});

test.each([
  ["v1.2.3", "1.2.4"],
  ["1.2.3", "1.2.3"],
  ["v1.2", "1.2"],
  ["v01.2.3", "01.2.3"],
  ["v1.02.3", "1.02.3"],
  ["v1.2.03", "1.2.03"],
  ["v1.2.3-rc.1", "1.2.3-rc.1"],
  ["v1.2.3+build", "1.2.3+build"],
])("rejects tag %s for package version %s", (tag, version) => {
  expect(matchesReleaseTag(tag, version)).toBe(false);
});
