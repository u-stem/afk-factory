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
});

describe("postMergeValue", () => {
  test("says that the CI failed in a short phrase", () => {
    expect(postMergeValue("ci_failed")).toBe("CI が失敗");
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
