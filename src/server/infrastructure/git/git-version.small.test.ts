import { describe, expect, test } from "bun:test";

import {
  isAtLeast,
  MERGE_TREE_WRITE_TREE_VERSION,
  parseGitVersion,
} from "@/server/infrastructure/git/git-version";

describe("parseGitVersion", () => {
  test.each([
    ["git version 2.56.1\n", { major: 2, minor: 56, patch: 1 }],
    ["git version 2.38.0", { major: 2, minor: 38, patch: 0 }],
    ["git version 2.39.5 (Apple Git-154)\n", { major: 2, minor: 39, patch: 5 }],
    ["git version 2.45.1.windows.1\n", { major: 2, minor: 45, patch: 1 }],
    ["git version 2.46\n", { major: 2, minor: 46, patch: 0 }],
    ["git version 2.47.0-rc1\n", { major: 2, minor: 47, patch: 0 }],
  ])("reads %p", (stdout, expected) => {
    expect(parseGitVersion(stdout)).toEqual(expected);
  });

  test.each([
    ["an empty output", ""],
    ["a name that is not git", "hg version 6.1\n"],
    ["a version without a minor number", "git version 2\n"],
    ["a text that follows other lines", "warning\ngit version 2.40.0\n"],
  ])("throws for %s", (_case, stdout) => {
    expect(() => parseGitVersion(stdout)).toThrow(
      "could not read the version of git",
    );
  });
});

describe("isAtLeast", () => {
  const WANTED = MERGE_TREE_WRITE_TREE_VERSION;

  test("is 2.38 the first version that has git merge-tree --write-tree", () => {
    expect(WANTED).toEqual({ major: 2, minor: 38 });
  });

  test.each([
    [{ major: 2, minor: 38, patch: 0 }, true],
    [{ major: 2, minor: 56, patch: 1 }, true],
    [{ major: 3, minor: 0, patch: 0 }, true],
    [{ major: 2, minor: 37, patch: 9 }, false],
    [{ major: 1, minor: 99, patch: 0 }, false],
  ])("answers for %p", (version, expected) => {
    expect(isAtLeast(version, WANTED)).toBe(expected);
  });
});
