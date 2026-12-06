import { describe, expect, test } from "bun:test";

import { parseBranchLog } from "@/server/infrastructure/git/log-output";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

describe("parseBranchLog", () => {
  test("reads the SHA, the number of parents and the message of each commit", () => {
    const stdout = `${B} ${A}\nfeat: add\n\nbody\n\0${C} ${B} ${A}\nMerge branch 'main'\n\0`;

    expect(parseBranchLog(stdout)).toEqual([
      { sha: B, parentCount: 1, message: "feat: add\n\nbody" },
      { sha: C, parentCount: 2, message: "Merge branch 'main'" },
    ]);
  });

  test("reads a commit without parents", () => {
    expect(parseBranchLog(`${A} \nInitial commit\n\0`)).toEqual([
      { sha: A, parentCount: 0, message: "Initial commit" },
    ]);
  });

  test("returns nothing for an empty output", () => {
    expect(parseBranchLog("")).toEqual([]);
  });
});
