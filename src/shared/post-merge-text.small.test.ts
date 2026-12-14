import { describe, expect, test } from "bun:test";

import {
  POST_MERGE_ACK_LABEL,
  postMergeHint,
  postMergeTitle,
  postMergeValue,
} from "@/shared/post-merge-text";

describe("postMergeTitle", () => {
  test("says that the CI failed", () => {
    expect(postMergeTitle("ci_failed")).toBe("マージの後の CI が失敗しました");
  });

  test("says that the merge was reverted", () => {
    expect(postMergeTitle("reverted")).toBe("マージが revert されました");
  });

  test("says both in one sentence", () => {
    expect(postMergeTitle("both")).toBe(
      "マージの後の CI が失敗し、マージが revert されました",
    );
  });
});

describe("postMergeValue", () => {
  test.each([
    ["ci_failed", "CI が失敗"],
    ["reverted", "revert された"],
    ["both", "CI が失敗し、revert された"],
  ] as const)("says %s as %s", (problem, text) => {
    expect(postMergeValue(problem)).toBe(text);
  });
});

describe("postMergeHint", () => {
  test("names the command that marks the problem as seen", () => {
    expect(postMergeHint("afkctl mark-merge-seen 16")).toBe(
      "確認したら: afkctl mark-merge-seen 16",
    );
  });
});

describe("POST_MERGE_ACK_LABEL", () => {
  test("is the label of the button", () => {
    expect(POST_MERGE_ACK_LABEL).toBe("確認済みにする");
  });
});
