import { describe, expect, test } from "bun:test";

import {
  compareReleaseVersions,
  formatReleaseTag,
  highestReleaseTag,
  isReleaseTag,
  parseReleaseTag,
  releaseVersionOf,
} from "@/server/domain/release-tag";

describe("parseReleaseTag", () => {
  test("reads the three numbers", () => {
    expect(parseReleaseTag("v12.0.345")).toEqual({
      major: 12,
      minor: 0,
      patch: 345,
    });
  });

  test.each([
    "",
    "1.2.3",
    "v1",
    "v1.2",
    "v1.2.3.4",
    "v1.2.3-rc1",
    "v1.2.3+build",
    "V1.2.3",
    "xv1.2.3",
    "v1.2.3\n",
    "v01.2.3",
    "v1.02.3",
    "v1.2.03",
    "v-1.2.3",
    "v1.2.99999999999999999999",
  ])("rejects %j", (name) => {
    expect(parseReleaseTag(name)).toBeNull();
  });
});

describe("formatReleaseTag", () => {
  test("puts v in front of the three numbers", () => {
    expect(formatReleaseTag({ major: 0, minor: 2, patch: 10 })).toBe("v0.2.10");
  });
});

describe("releaseVersionOf", () => {
  test("drops the v", () => {
    expect(releaseVersionOf("v0.2.10")).toBe("0.2.10");
  });

  test("returns null for a name that is not a release tag", () => {
    expect(releaseVersionOf("v297")).toBeNull();
  });
});

describe("isReleaseTag", () => {
  test("accepts a release tag", () => {
    expect(isReleaseTag("v0.1.1")).toBe(true);
  });

  test("rejects a name that is not a release tag", () => {
    expect(isReleaseTag("v1")).toBe(false);
  });
});

describe("compareReleaseVersions", () => {
  test("compares the major number first", () => {
    expect(
      compareReleaseVersions(
        { major: 2, minor: 0, patch: 0 },
        { major: 1, minor: 9, patch: 9 },
      ),
    ).toBeGreaterThan(0);
  });

  test("compares the minor number next", () => {
    expect(
      compareReleaseVersions(
        { major: 1, minor: 1, patch: 0 },
        { major: 1, minor: 2, patch: 0 },
      ),
    ).toBeLessThan(0);
  });

  test("compares the patch number last", () => {
    expect(
      compareReleaseVersions(
        { major: 1, minor: 2, patch: 3 },
        { major: 1, minor: 2, patch: 2 },
      ),
    ).toBeGreaterThan(0);
  });

  test("returns zero for the same version", () => {
    expect(
      compareReleaseVersions(
        { major: 1, minor: 2, patch: 3 },
        { major: 1, minor: 2, patch: 3 },
      ),
    ).toBe(0);
  });
});

describe("highestReleaseTag", () => {
  test("compares numbers, not text", () => {
    expect(highestReleaseTag(["v0.9.0", "v0.10.0", "v0.2.0"])).toBe("v0.10.0");
  });

  test("ignores names that are not release tags", () => {
    expect(
      highestReleaseTag(["nightly", "v0.3.0", "v0.4.0-rc1", "1.0.0"]),
    ).toBe("v0.3.0");
  });

  test("returns null when no name is a release tag", () => {
    expect(highestReleaseTag(["nightly", "v297"])).toBeNull();
  });

  test("returns null for an empty list", () => {
    expect(highestReleaseTag([])).toBeNull();
  });
});
