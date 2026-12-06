import { describe, expect, test } from "bun:test";

import { parseCommitLog } from "@/server/infrastructure/gitleaks/commit-log";

const A = "a".repeat(40);
const B = "b".repeat(64);

describe("parseCommitLog", () => {
  test("reads each commit and its message", () => {
    expect(parseCommitLog(`${A}\nfix: one\n\nbody\n\0${B}\n\0`)).toEqual([
      { sha: A, text: "fix: one\n\nbody\n" },
      { sha: B, text: "" },
    ]);
  });

  test("reads no commits from empty output", () => {
    expect(parseCommitLog("")).toEqual([]);
  });

  test.each([
    ["a record without a SHA", "not a sha\nmessage\n\0"],
    ["a record without the newline after the SHA", `${A}\0`],
    ["output that does not end with NUL", `${A}\nmessage`],
  ])("cannot read %s", (_case, stdout) => {
    expect(parseCommitLog(stdout)).toBeUndefined();
  });
});
