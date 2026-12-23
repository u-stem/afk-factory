import { describe, expect, test } from "bun:test";

import { PROBLEMS, selectProblems } from "./problems";

const DEFECTS = PROBLEMS.flatMap((problem) => problem.defects);

describe("the problems", () => {
  test("have defects whose names do not repeat", () => {
    const ids = DEFECTS.map((defect) => defect.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  test("name each defect after its pull request", () => {
    for (const { pr, defects } of PROBLEMS) {
      for (const { id } of defects) expect(id).toStartWith(`${pr}-`);
    }
  });

  // 結果は、先頭のコミットで問題を見分ける。
  test("have one entry for each commit", () => {
    const heads = PROBLEMS.map((problem) => problem.head);

    expect(new Set(heads).size).toBe(heads.length);
  });

  test("point at commits by their full names", () => {
    for (const { base, head } of PROBLEMS) {
      expect(`${base} ${head}`).toMatch(/^[0-9a-f]{40} [0-9a-f]{40}$/);
    }
  });

  test("have about ten defects to run every day", () => {
    const count = selectProblems(PROBLEMS, "everyday").flatMap(
      (problem) => problem.defects,
    ).length;

    expect(count).toBeGreaterThanOrEqual(8);
    expect(count).toBeLessThanOrEqual(12);
  });

  // 答えの文を、そのまま頼みに写す誤りだけを見つける。言い換えた答えは、書く人と読む人が確かめる。
  test("do not copy the answer into the text for the review", () => {
    for (const { title, description, defects } of PROBLEMS) {
      for (const { what, foundWhen } of defects) {
        const sentences = `${what}${foundWhen}`.split("。").filter(Boolean);
        for (const sentence of sentences) {
          expect(`${title}${description}`).not.toContain(sentence);
        }
      }
    }
  });
});

describe("selectProblems", () => {
  test("selects every problem", () => {
    expect(selectProblems(PROBLEMS, "all")).toEqual(PROBLEMS);
  });

  test("keeps only the named defects of a commit", () => {
    const [selected, ...rest] = selectProblems(PROBLEMS, [
      "370-long-line-tail",
    ]);

    expect(rest).toEqual([]);
    expect(selected?.defects.map((defect) => defect.id)).toEqual([
      "370-long-line-tail",
    ]);
  });

  test("rejects a name that it does not know", () => {
    expect(() => selectProblems(PROBLEMS, ["1-none"])).toThrow(
      "Unknown problems: 1-none",
    );
  });
});
