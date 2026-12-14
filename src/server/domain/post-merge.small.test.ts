import { describe, expect, test } from "bun:test";

import {
  isPostMergeCi,
  judgePostMergeCi,
  POST_MERGE_CI_NONE_AFTER_MS,
  postMergeProblemOf,
  revertsCommit,
} from "@/server/domain/post-merge";

const MERGED_AT = new Date("2026-12-01T00:00:00.000Z");

function after(ms: number): Date {
  return new Date(MERGED_AT.getTime() + ms);
}

describe("isPostMergeCi", () => {
  test.each(["passed", "failed", "none"])("accepts %s", (value) => {
    expect(isPostMergeCi(value)).toBe(true);
  });

  test.each(["", "PASSED", "pending", "success"])("rejects %s", (value) => {
    expect(isPostMergeCi(value)).toBe(false);
  });
});

describe("judgePostMergeCi", () => {
  test("passes a successful check", () => {
    expect(judgePostMergeCi("success", MERGED_AT, after(1000))).toBe("passed");
  });

  test("fails a failed check", () => {
    expect(judgePostMergeCi("failure", MERGED_AT, after(1000))).toBe("failed");
  });

  test("waits for a check that has not finished", () => {
    expect(judgePostMergeCi("pending", MERGED_AT, after(1000))).toBeNull();
  });

  test("waits when there is no check yet and the merge is recent", () => {
    expect(judgePostMergeCi("none", MERGED_AT, after(1000))).toBeNull();
  });

  test("waits when there is no check and the merge is exactly the limit old", () => {
    expect(
      judgePostMergeCi("none", MERGED_AT, after(POST_MERGE_CI_NONE_AFTER_MS)),
    ).toBeNull();
  });

  test("decides there is no CI when there is no check after the limit", () => {
    expect(
      judgePostMergeCi(
        "none",
        MERGED_AT,
        after(POST_MERGE_CI_NONE_AFTER_MS + 1),
      ),
    ).toBe("none");
  });

  test("does not wait for a finished check however old the merge is", () => {
    expect(
      judgePostMergeCi(
        "failure",
        MERGED_AT,
        after(POST_MERGE_CI_NONE_AFTER_MS * 3),
      ),
    ).toBe("failed");
  });
});

describe("revertsCommit", () => {
  const SHA = "a1b2c3d4".repeat(5);

  test.each([
    [
      "a message of the revert command",
      `Revert "feat: add it"\n\nThis reverts commit ${SHA}.`,
    ],
    [
      "a message without the full stop",
      `Revert it\n\nThis reverts commit ${SHA}`,
    ],
    [
      "a message with more text after the commit",
      `Revert it\n\nThis reverts commit ${SHA}, which broke the build.\n`,
    ],
    [
      "a message with more than one reverted commit",
      `Revert two\n\nThis reverts commit ${"f".repeat(40)}.\nThis reverts commit ${SHA}.`,
    ],
    [
      "a message that ends the line with the commit",
      `x\n\nThis reverts commit ${SHA}\n`,
    ],
  ])("finds the commit in %s", (_case, message) => {
    expect(revertsCommit(message, SHA)).toBe(true);
  });

  test.each([
    ["an empty message", ""],
    ["a message that does not mention it", "fix: handle the empty cart"],
    ["an abbreviated commit id", `This reverts commit ${SHA.slice(0, 7)}.`],
    ["a title that only says revert", `Revert "feat: add it"`],
    ["another commit", `This reverts commit ${"b".repeat(40)}.`],
    [
      "a commit id that is longer",
      `This reverts commit ${SHA}0123456789abcdef.`,
    ],
    ["the commit id without the sentence", `Refs ${SHA}`],
    ["the sentence in other letters", `this reverts commit ${SHA}`],
  ])("does not find the commit in %s", (_case, message) => {
    expect(revertsCommit(message, SHA)).toBe(false);
  });

  test("finds the commit after a longer commit id that starts the same", () => {
    const message = `This reverts commit ${SHA}ff.\nThis reverts commit ${SHA}.`;

    expect(revertsCommit(message, SHA)).toBe(true);
  });
});

describe("postMergeProblemOf", () => {
  const REVERTED_AT = new Date("2026-12-02T00:00:00.000Z");

  test("names a failed CI", () => {
    expect(postMergeProblemOf("failed", null)).toBe("ci_failed");
  });

  test("names a revert", () => {
    expect(postMergeProblemOf(null, REVERTED_AT)).toBe("reverted");
  });

  test("names both when the CI failed and the merge was reverted", () => {
    expect(postMergeProblemOf("failed", REVERTED_AT)).toBe("both");
  });

  test.each(["passed", "none", null] as const)(
    "names nothing for the result %s",
    (ci) => {
      expect(postMergeProblemOf(ci, null)).toBeNull();
    },
  );

  test("names only the revert when the CI passed", () => {
    expect(postMergeProblemOf("passed", REVERTED_AT)).toBe("reverted");
  });
});
