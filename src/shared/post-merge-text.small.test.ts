import { describe, expect, test } from "bun:test";

import {
  postMergeBandText,
  postMergeProblemOfState,
  postMergeTitle,
  postMergeValue,
} from "@/shared/post-merge-text";

describe("postMergeTitle", () => {
  test("says that the CI failed", () => {
    expect(postMergeTitle("ci_failed")).toBe("マージの後の CI が失敗しました");
  });

  test("says that the CI has not finished", () => {
    expect(postMergeTitle("ci_pending")).toBe(
      "マージの後の CI が終わっていません",
    );
  });
});

describe("postMergeBandText", () => {
  test.each([
    [
      "ci_failed",
      "マージの後の CI が失敗しました。GitHub で確認してください。再実行か後のマージで通れば自動で完了になります。待たずに完了にもできます。",
    ],
    [
      "ci_pending",
      "マージの後の CI が終わっていません。終われば自動で完了になります。待たずに完了にもできます。",
    ],
  ] as const)("tells what happened and what to do for %s", (problem, text) => {
    expect(postMergeBandText(problem)).toBe(text);
  });

  test("does not promise to finish by itself when the failed CI is not watched", () => {
    expect(postMergeBandText("ci_failed", true)).toBe(
      "マージの後の CI が失敗しました。リポジトリをプロダクトから外したので、通っても自動では完了になりません。GitHub で確認して完了にしてください。",
    );
  });
});

describe("postMergeValue", () => {
  test.each([
    ["waiting", "CI を待っています"],
    ["pending", "CI が終わっていません"],
    ["passed", "CI が通りました"],
    ["failed", "CI が失敗しました"],
    ["failed_unwatched", "CI が失敗しました"],
    ["none", "CI なし"],
  ] as const)("says %s as %s", (state, text) => {
    expect(postMergeValue(state)).toBe(text);
  });
});

describe("postMergeProblemOfState", () => {
  test.each([
    ["failed", "ci_failed"],
    ["failed_unwatched", "ci_failed"],
    ["pending", "ci_pending"],
  ] as const)(
    "names %s as %s while the item waits for the CI",
    (state, problem) => {
      expect(postMergeProblemOfState("merge_checking", state)).toBe(problem);
    },
  );

  test.each(["waiting", "passed", "none", null] as const)(
    "names nothing for %s while the item waits for the CI",
    (state) => {
      expect(postMergeProblemOfState("merge_checking", state)).toBeNull();
    },
  );

  test("names nothing for an item that is done, even when the CI failed", () => {
    expect(postMergeProblemOfState("done", "failed")).toBeNull();
  });
});
