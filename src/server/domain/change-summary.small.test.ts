import { describe, expect, test } from "bun:test";

import { hasCaution, toChangeSummary } from "@/server/domain/change-summary";
import type { ReviewFlag } from "@/server/domain/review-flags";

function counted(added: number, deleted: number, path = "src/a.ts") {
  return { path, added, deleted };
}

const BINARY = { path: "logo.png", added: null, deleted: null };

describe("toChangeSummary", () => {
  test("counts the files of the diff", () => {
    const diff = [counted(1, 0), counted(2, 3), BINARY];

    expect(toChangeSummary(diff, []).fileCount).toBe(3);
  });

  test("sums the added lines", () => {
    const diff = [counted(10, 1), counted(5, 2)];

    expect(toChangeSummary(diff, []).addedLines).toBe(15);
  });

  test("sums the deleted lines", () => {
    const diff = [counted(10, 1), counted(5, 2)];

    expect(toChangeSummary(diff, []).deletedLines).toBe(3);
  });

  test("counts the files whose lines are unknown, apart from the sums", () => {
    const diff = [counted(10, 1), BINARY, BINARY];

    expect(toChangeSummary(diff, [])).toEqual({
      fileCount: 3,
      addedLines: 10,
      deletedLines: 1,
      binaryFileCount: 2,
      productionLines: 11,
      flags: [],
    });
  });

  test("counts the lines of production code apart from tests, documents and generated files", () => {
    const diff = [
      counted(10, 1),
      counted(100, 0, "src/a.small.test.ts"),
      counted(200, 0, "docs/a.md"),
      counted(300, 0, "bun.lock"),
      BINARY,
    ];

    expect(toChangeSummary(diff, []).productionLines).toBe(11);
  });

  test("treats a file with only one unknown count as unknown", () => {
    const diff = [{ path: "src/a.ts", added: 4, deleted: null }];

    expect(toChangeSummary(diff, []).binaryFileCount).toBe(1);
  });

  test("keeps the kind of each flag with how many paths matched, and drops the paths", () => {
    const flags: readonly ReviewFlag[] = [
      {
        kind: "dependencies",
        reason: "依存の宣言かロックファイルを変えた",
        paths: ["package.json", "bun.lock"],
      },
      {
        kind: "closing_reference",
        reason: "閉じる",
        paths: ["#12"],
      },
    ];

    expect(toChangeSummary([], flags).flags).toEqual([
      { kind: "dependencies", count: 2 },
      { kind: "closing_reference", count: 1 },
    ]);
  });

  test("returns an empty summary for an empty diff", () => {
    expect(toChangeSummary([], [])).toEqual({
      fileCount: 0,
      addedLines: 0,
      deletedLines: 0,
      binaryFileCount: 0,
      productionLines: 0,
      flags: [],
    });
  });
});

describe("hasCaution", () => {
  test("is true when a flag was found", () => {
    expect(hasCaution({ flags: [{ kind: "migrations", count: 1 }] })).toBe(
      true,
    );
  });

  test("is false when no flag was found", () => {
    expect(hasCaution({ flags: [] })).toBe(false);
  });

  test("is false when the change was not recorded", () => {
    expect(hasCaution(null)).toBe(false);
  });
});
