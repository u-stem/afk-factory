import { describe, expect, test } from "bun:test";

import {
  chooseSurvivors,
  hasTimeForMutationTest,
  type Mutant,
  mutationTestLine,
  survivingMutantOf,
} from "@/server/domain/mutation-test";
import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";

const MINUTE = 60_000;

type Spot = readonly [line: number, column: number];

function mutantAt(
  path: string,
  start: Spot,
  end: Spot = [start[0], start[1] + 1],
  status = "Survived",
): Mutant {
  return {
    path,
    status,
    mutatorName: "BlockStatement",
    location: {
      start: { line: start[0], column: start[1] },
      end: { line: end[0], column: end[1] },
    },
    replacement: "{}",
  };
}

const placesOf = (mutants: readonly Mutant[]) =>
  mutants.map(({ path, location: { start } }) => [
    path,
    start.line,
    start.column,
  ]);

const CHANGED = new Map([["a.ts", new Set([5])]]);

describe("hasTimeForMutationTest", () => {
  test("needs the time of the command, the review and the text of the pull request", () => {
    expect([
      hasTimeForMutationTest(20 * MINUTE - 1, PRE_PR_REVIEW_LIMITS),
      hasTimeForMutationTest(20 * MINUTE, PRE_PR_REVIEW_LIMITS),
    ]).toEqual([false, true]);
  });

  test("keeps the time of a review whose cap was raised", () => {
    const review = { ...PRE_PR_REVIEW_LIMITS, capMs: 30 * MINUTE };

    expect([
      hasTimeForMutationTest(40 * MINUTE - 1, review),
      hasTimeForMutationTest(40 * MINUTE, review),
    ]).toEqual([false, true]);
  });
});

describe("mutationTestLine", () => {
  const BASE = {
    runId: "run-1",
    headSha: "a".repeat(40),
    createdAt: new Date("2026-12-09T09:00:00.000Z"),
    state: "finished",
  } as const;
  const REPORTED = {
    ...BASE,
    outcome: "reported",
    reason: null,
    mutantCount: 42,
    handedCount: 7,
  } as const;
  const NOW_AND_HERE = { atCreation: false, beforeFix: false };

  test("writes how many mutants were on the changed lines and how many were handed", () => {
    expect(mutationTestLine(REPORTED, NOW_AND_HERE)).toBe(
      "ミューテーションテスト: 変えた行の変異42件、PR 前のレビューに渡した生き残り7件",
    );
  });

  test.each([
    ["review_not_run", "PR 前のレビューを行わなかったため"],
    ["time_short", "1回の実行の残りの時間が足りなかったため"],
    ["diff_unreadable", "変更の差分を読めなかったため"],
    ["timed_out", "コマンドが時間の上限までに終わらなかったため"],
    ["sandbox_failed", "コマンドを実行する VM を使えなくなったため"],
    ["no_report", "コマンドが報告を書かなかったため"],
    ["report_invalid", "報告の形が合わなかったため"],
    ["report_unreadable", "報告を読めないか、前の報告を消せなかったため"],
    ["unreadable_record", "記録を読み込めず、結果は分かりません"],
  ] as const)("writes why there is no result: %s", (reason, text) => {
    const test = {
      ...BASE,
      outcome: "no_result",
      reason,
      mutantCount: null,
      handedCount: null,
    } as const;

    expect(mutationTestLine(test, NOW_AND_HERE)).toBe(
      `ミューテーションテスト: 結果なし（${text}）`,
    );
  });

  test.each([
    [
      { atCreation: false, beforeFix: true },
      "PR 前のレビューの指摘を直す前の結果です",
    ],
    [{ atCreation: true, beforeFix: false }, "PR を作ったときの結果です"],
    [
      { atCreation: true, beforeFix: true },
      "PR を作ったときの、PR 前のレビューの指摘を直す前の結果です",
    ],
  ])("says of which time the result is: %j", (when, text) => {
    expect(mutationTestLine(REPORTED, when)).toEndWith(`生き残り7件。${text}`);
  });

  test.each([
    [
      { atCreation: false, beforeFix: true },
      "PR 前のレビューの指摘を直す前の記録です",
    ],
    [{ atCreation: true, beforeFix: false }, "PR を作ったときの記録です"],
    [
      { atCreation: true, beforeFix: true },
      "PR を作ったときの、PR 前のレビューの指摘を直す前の記録です",
    ],
  ])("does not call a missing result a result: %j", (when, text) => {
    const test = {
      ...BASE,
      outcome: "no_result",
      reason: "no_report",
      mutantCount: null,
      handedCount: null,
    } as const;

    expect(mutationTestLine(test, when)).toBe(
      `ミューテーションテスト: 結果なし（コマンドが報告を書かなかったため）。${text}`,
    );
  });
});

describe("chooseSurvivors", () => {
  test.each([
    ["on a changed line", [5, 1], [5, 9], 1],
    ["that ends on a changed line", [3, 1], [5, 2], 1],
    ["that starts on a changed line", [5, 9], [8, 1], 1],
    ["around a changed line", [1, 1], [9, 1], 1],
    ["above a changed line", [4, 1], [4, 9], 0],
    ["below a changed line", [6, 1], [6, 9], 0],
    ["that ends at the first column of a changed line", [4, 1], [5, 1], 0],
    ["that is empty at the first column of a changed line", [5, 1], [5, 1], 1],
  ] as const)("for a mutant %s", (_case, start, end, total) => {
    const chosen = chooseSurvivors([mutantAt("a.ts", start, end)], CHANGED);

    expect([chosen.total, chosen.chosen.length]).toEqual([total, total]);
  });

  test("does not read a path in another way", () => {
    expect(chooseSurvivors([mutantAt("./a.ts", [5, 1])], CHANGED).total).toBe(
      0,
    );
  });

  test("hands only the mutants that no test found, and counts all of them", () => {
    const mutants = [
      "Survived",
      "NoCoverage",
      "Killed",
      "Timeout",
      "CompileError",
      "Ignored",
    ].map((status, index) =>
      mutantAt("a.ts", [5, index + 1], undefined, status),
    );

    const chosen = chooseSurvivors(mutants, CHANGED);

    expect([
      chosen.total,
      chosen.chosen.map((mutant) => mutant.status),
      chosen.omitted,
    ]).toEqual([6, ["Survived", "NoCoverage"], 0]);
  });

  test("orders the mutants by path, line and column", () => {
    const changed = new Map([
      ["a.ts", new Set([2, 10])],
      ["b.ts", new Set([1])],
    ]);

    const { chosen } = chooseSurvivors(
      [
        mutantAt("b.ts", [1, 1]),
        mutantAt("a.ts", [10, 1]),
        mutantAt("a.ts", [2, 9]),
        mutantAt("a.ts", [2, 3]),
      ],
      changed,
    );

    expect(placesOf(chosen)).toEqual([
      ["a.ts", 2, 3],
      ["a.ts", 2, 9],
      ["a.ts", 10, 1],
      ["b.ts", 1, 1],
    ]);
  });

  test("takes 30 mutants evenly from the files, and counts the rest", () => {
    const sizes = [
      ["a.ts", 40],
      ["b.ts", 3],
      ["c.ts", 20],
    ] as const;
    const mutants = sizes.flatMap(([path, size]) =>
      Array.from({ length: size }, (_, index) =>
        mutantAt(path, [1, index + 1]),
      ),
    );
    const changed = new Map(sizes.map(([path]) => [path, new Set([1])]));

    const { total, chosen, omitted } = chooseSurvivors(mutants, changed);

    expect([
      total,
      omitted,
      sizes.map(([path]) => chosen.filter((one) => one.path === path).length),
    ]).toEqual([63, 33, [14, 3, 13]]);
  });
});

describe("survivingMutantOf", () => {
  const LINES = ["if (a) {", "  run();", "}"];

  test("cuts the code out of the lines", () => {
    expect(
      survivingMutantOf(mutantAt("a.ts", [1, 5], [1, 6]), LINES).original,
    ).toBe("a");
  });

  test("cuts code that spans lines", () => {
    expect(
      survivingMutantOf(mutantAt("a.ts", [1, 8], [3, 2]), LINES).original,
    ).toBe("{\n  run();\n}");
  });

  test("keeps the place, the kind and the replacement", () => {
    expect(survivingMutantOf(mutantAt("a.ts", [1, 5], [1, 6]), LINES)).toEqual({
      path: "a.ts",
      start: { line: 1, column: 5 },
      end: { line: 1, column: 6 },
      mutator: "BlockStatement",
      original: "a",
      replacement: "{}",
    });
  });

  test("has no code and no replacement when neither could be read", () => {
    const { original, replacement } = survivingMutantOf(
      { ...mutantAt("a.ts", [1, 5]), replacement: undefined },
      undefined,
    );

    expect([original, replacement]).toEqual([null, null]);
  });

  test("cuts long texts at 300 characters, and marks the cut", () => {
    const { original, replacement } = survivingMutantOf(
      { ...mutantAt("a.ts", [1, 1], [1, 302]), replacement: "y".repeat(300) },
      ["x".repeat(301)],
    );

    expect([original, replacement]).toEqual([
      `${"x".repeat(300)}…`,
      "y".repeat(300),
    ]);
  });
});
