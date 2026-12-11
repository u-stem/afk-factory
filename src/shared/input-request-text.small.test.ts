import { describe, expect, test } from "bun:test";

import {
  INPUT_REQUEST_TEXTS,
  inputFactRows,
  type InputFacts,
} from "@/shared/input-request-text";

const FACTS: InputFacts = {
  failedCheck: "lint",
  fixCount: 2,
  fixLimit: 2,
  activeMs: 12 * 60_000,
  costUsd: 0.756,
  headSha: "a".repeat(40),
  changes: {
    files: 3,
    additions: 120,
    deletions: 14,
    paths: ["src/a.ts", "src/b.ts"],
    omitted: 1,
  },
  uncommitted: { paths: ["docs/x.md", "docs/y.md"], omitted: 0 },
  reviewFlags: [],
};

function rowOf(label: string, facts: InputFacts | null = FACTS) {
  return inputFactRows("checks_failed", facts, { withReason: true }).find(
    (row) => row.label === label,
  );
}

describe("INPUT_REQUEST_TEXTS", () => {
  test("names the notes of the card in the words of the screen and the CLI", () => {
    expect(INPUT_REQUEST_TEXTS).toEqual({
      factsHeading: "ファクトリーが確かめたこと",
      messageHeading: "エージェントが最後に書いた文",
      messageNote:
        "エージェントが書いたもので、ファクトリーは確かめていません。",
      messageTruncated: "長いため、前の部分を省いています。",
      messageGone: "エージェントの最後の文は、残っていません。",
      noteHeading: "補足",
      noteHint: "書いた文は、続きの実行でエージェントに渡します。",
      completeNoChange: "変更不要で完了にする",
      closeIssue: "元の Issue も閉じる",
      unreadable: "読めませんでした",
    });
  });
});

describe("inputFactRows", () => {
  test("starts with the reason that the run stopped", () => {
    expect(
      inputFactRows("checks_failed", FACTS, { withReason: true })[0],
    ).toEqual({
      label: "止まった理由",
      text: "検証が通りませんでした",
    });
  });

  test("leaves out the reason when the screen already says it elsewhere", () => {
    expect(
      inputFactRows("checks_failed", FACTS, { withReason: false }).map(
        (row) => row.label,
      ),
    ).not.toContain("止まった理由");
  });

  test("still starts with the check that did not pass when the reason is left out", () => {
    expect(
      inputFactRows("checks_failed", FACTS, { withReason: false })[0]?.label,
    ).toBe("通らなかった検証");
  });

  test("gives the check that did not pass, as code", () => {
    expect(rowOf("通らなかった検証")).toEqual({
      label: "通らなかった検証",
      text: "",
      code: "lint",
    });
  });

  test("leaves out the check when no check failed", () => {
    expect(rowOf("通らなかった検証", { ...FACTS, failedCheck: null })).toBe(
      undefined,
    );
  });

  test("gives the number of fixes with the limit", () => {
    expect(rowOf("直した回数")).toEqual({
      label: "直した回数",
      text: "2 回（上限 2 回）",
    });
  });

  test("gives the active time in minutes", () => {
    expect(rowOf("動いていた時間")).toEqual({
      label: "動いていた時間",
      text: "12 分",
    });
  });

  test("gives the cost in dollars", () => {
    expect(rowOf("費用")).toEqual({ label: "費用", text: "$0.76" });
  });

  test("gives the changed files with the lines and the paths up to the limit", () => {
    expect(rowOf("変えたファイル")).toEqual({
      label: "変えたファイル",
      text: "3 件（+120 −14）",
      paths: ["src/a.ts", "src/b.ts"],
      more: "ほか 1 件",
    });
  });

  test("says that it could not read the changed files", () => {
    expect(rowOf("変えたファイル", { ...FACTS, changes: null })).toEqual({
      label: "変えたファイル",
      text: "読めませんでした",
    });
  });

  test("leaves out the more line when every path is listed", () => {
    expect(
      rowOf("変えたファイル", {
        ...FACTS,
        changes: {
          files: 3,
          additions: 120,
          deletions: 14,
          paths: ["src/a.ts", "src/b.ts"],
          omitted: 0,
        },
      }),
    ).toEqual({
      label: "変えたファイル",
      text: "3 件（+120 −14）",
      paths: ["src/a.ts", "src/b.ts"],
    });
  });

  test("tells that the uncommitted changes are not in the number above", () => {
    expect(rowOf("コミットしていない変更")).toEqual({
      label: "コミットしていない変更",
      text: "2 件あります。上の数には含みません。",
      paths: ["docs/x.md", "docs/y.md"],
    });
  });

  test("counts the omitted paths of the uncommitted changes", () => {
    expect(
      rowOf("コミットしていない変更", {
        ...FACTS,
        uncommitted: { paths: ["docs/x.md"], omitted: 4 },
      }),
    ).toEqual({
      label: "コミットしていない変更",
      text: "5 件あります。上の数には含みません。",
      paths: ["docs/x.md"],
      more: "ほか 4 件",
    });
  });

  test("leaves out the row when nothing is uncommitted", () => {
    expect(
      rowOf("コミットしていない変更", {
        ...FACTS,
        uncommitted: { paths: [], omitted: 0 },
      }),
    ).toBeUndefined();
  });

  test("says that it could not read the uncommitted changes", () => {
    expect(
      rowOf("コミットしていない変更", { ...FACTS, uncommitted: null }),
    ).toEqual({ label: "コミットしていない変更", text: "読めませんでした" });
  });

  test("says none when no change needs the eyes of a person", () => {
    expect(rowOf("人の確認が要る変更")).toEqual({
      label: "人の確認が要る変更",
      text: "なし",
    });
  });

  test("gives each flag with its reason and its paths", () => {
    expect(
      rowOf("人の確認が要る変更", {
        ...FACTS,
        reviewFlags: [
          { reason: "依存の定義を変えた", paths: ["package.json"] },
        ],
      }),
    ).toEqual({
      label: "人の確認が要る変更",
      text: "",
      flags: [{ reason: "依存の定義を変えた", paths: ["package.json"] }],
    });
  });

  test("says that it could not read the flags", () => {
    expect(
      rowOf("人の確認が要る変更", { ...FACTS, reviewFlags: null }),
    ).toEqual({ label: "人の確認が要る変更", text: "読めませんでした" });
  });

  test("gives the reason and one row that says it could not read when the facts are gone", () => {
    expect(
      inputFactRows("missing_trailer", null, { withReason: true }),
    ).toEqual([
      {
        label: "止まった理由",
        text: "Co-Authored-By の行がないコミットが残りました",
      },
      { label: "確かめたこと", text: "読めませんでした" },
    ]);
  });

  test("gives only the row that says it could not read when the facts are gone and the reason is left out", () => {
    expect(
      inputFactRows("missing_trailer", null, { withReason: false }),
    ).toEqual([{ label: "確かめたこと", text: "読めませんでした" }]);
  });
});
