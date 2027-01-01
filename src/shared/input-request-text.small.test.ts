import { describe, expect, test } from "bun:test";

import {
  INPUT_REQUEST_TEXTS,
  inputFactRows,
  type InputFacts,
  inputNoteLabel,
} from "@/shared/input-request-text";

const FACTS: InputFacts = {
  failedCheck: "lint",
  fixCount: 2,
  fixLimit: 2,
  activeMs: 12 * 60_000,
  costUsd: 0.756,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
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
  test("tells what a question without an answer can cause", () => {
    expect(INPUT_REQUEST_TEXTS.unanswered(2)).toBe(
      "未回答の点が2件あり、また止まることがあります。",
    );
  });

  test("names the notes of the card in the words of the screen and the CLI", () => {
    expect(INPUT_REQUEST_TEXTS).toEqual({
      factsHeading: "確認できたこと",
      messageHeading: "エージェントが最後に書いた文",
      messageNote: "エージェントが書いたもので、内容は未確認です。",
      briefNote: "エージェントの報告をまとめたもので、内容は未確認です。",
      unanswered: expect.any(Function),
      messageTruncated: "長いため前の部分を省いています。",
      messageGone: "エージェントの最後の文は残っていません。",
      noteHeading: "補足",
      noteHint: "書いた文は続きの実行でエージェントに渡します。",
      continueHint: [
        "新しいセッションで今のブランチの続きから始めます。",
        "時間と金額と直しの回数は数え直します。",
      ],
      continueAnyway: "補足して続ける",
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
      text: "2回（上限2回）",
    });
  });

  test("gives the active time in minutes", () => {
    expect(rowOf("動いていた時間")).toEqual({
      label: "動いていた時間",
      text: "12分",
    });
  });

  test("gives the cost in dollars", () => {
    expect(rowOf("費用")).toEqual({
      label: "費用",
      text: "$0.76（上限 $10.00）",
    });
  });

  test("gives the changed files with the lines and the paths up to the limit", () => {
    expect(rowOf("変えたファイル")).toEqual({
      label: "変えたファイル",
      text: "3件（+120 −14）",
      paths: ["src/a.ts", "src/b.ts"],
      more: "ほか1件",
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
      text: "3件（+120 −14）",
      paths: ["src/a.ts", "src/b.ts"],
    });
  });

  test("tells that the uncommitted changes are not in the number above", () => {
    expect(rowOf("コミットしていない変更")).toEqual({
      label: "コミットしていない変更",
      text: "2件あります。上の数には含みません。",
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
      text: "5件あります。上の数には含みません。",
      paths: ["docs/x.md"],
      more: "ほか4件",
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
    expect(rowOf("注意が必要な変更")).toEqual({
      label: "注意が必要な変更",
      text: "なし",
    });
  });

  test("gives each flag with its reason and its paths", () => {
    expect(
      rowOf("注意が必要な変更", {
        ...FACTS,
        reviewFlags: [
          { reason: "依存の定義を変えた", paths: ["package.json"] },
        ],
      }),
    ).toEqual({
      label: "注意が必要な変更",
      text: "",
      flags: [
        { reason: "依存の定義を変えた", paths: ["package.json"], count: 1 },
      ],
    });
  });

  test("says that it could not read the flags", () => {
    expect(rowOf("注意が必要な変更", { ...FACTS, reviewFlags: null })).toEqual({
      label: "注意が必要な変更",
      text: "読めませんでした",
    });
  });

  test("gives the reason and one row that says it could not read when the facts are gone", () => {
    expect(
      inputFactRows("missing_trailer", null, { withReason: true }),
    ).toEqual([
      {
        label: "止まった理由",
        text: "署名のないコミットが残りました",
      },
      { label: "記録", text: "読めませんでした" },
    ]);
  });

  test("gives only the row that says it could not read when the facts are gone and the reason is left out", () => {
    expect(
      inputFactRows("missing_trailer", null, { withReason: false }),
    ).toEqual([{ label: "記録", text: "読めませんでした" }]);
  });
});

// 事実が、同じ画面の知らせの帯と回の行に重なる行を、出さない選び(`informativeOnly`)。
const EMPTY_CHANGES = {
  files: 0,
  additions: 0,
  deletions: 0,
  paths: [],
  omitted: 0,
};
const NO_CHANGES: InputFacts = {
  ...FACTS,
  failedCheck: null,
  fixCount: 0,
  changes: EMPTY_CHANGES,
  uncommitted: { paths: [], omitted: 0 },
  reviewFlags: [],
};

function informativeRow(
  label: string,
  facts: InputFacts | null,
  failureKind: Parameters<typeof inputFactRows>[0] = "checks_failed",
) {
  return inputFactRows(failureKind, facts, {
    withReason: false,
    informativeOnly: true,
  }).find((row) => row.label === label);
}

describe("inputFactRows with informativeOnly", () => {
  test("leaves out the active time that the attempt row below shows", () => {
    expect(informativeRow("動いていた時間", FACTS)).toBeUndefined();
  });

  test("keeps the active time on a stop at the time limit, which the attempt row does not show", () => {
    expect(informativeRow("動いていた時間", FACTS, "time_exceeded")).toEqual({
      label: "動いていた時間",
      text: "12分",
    });
  });

  test("leaves out the cost that the attempt row below shows, unless the stop is at the budget", () => {
    expect(informativeRow("費用", FACTS)).toBeUndefined();
  });

  test("says only the cost when the limit was not kept", () => {
    expect(rowOf("費用", { ...FACTS, budgetUsd: null })?.text).toBe("$0.76");
  });

  test("keeps the cost against its limit on a stop at the budget", () => {
    expect(informativeRow("費用", FACTS, "budget_exceeded")).toEqual({
      label: "費用",
      text: "$0.76（上限 $10.00）",
    });
  });

  test("keeps only the cost on a stop at the budget when the limit was not kept", () => {
    expect(
      informativeRow("費用", { ...FACTS, budgetUsd: null }, "budget_exceeded")
        ?.text,
    ).toBe("$0.76");
  });

  test("leaves out the cost on a stop at the time limit too", () => {
    expect(informativeRow("費用", FACTS, "time_exceeded")).toBeUndefined();
  });

  test("keeps the number of fixes when a fix was made", () => {
    expect(informativeRow("直した回数", FACTS)).toEqual({
      label: "直した回数",
      text: "2回（上限2回）",
    });
  });

  test("leaves out the number of fixes when the band already says the limit was reached", () => {
    expect(
      inputFactRows("checks_failed", FACTS, {
        withReason: false,
        informativeOnly: true,
        bandSaysFixLimit: true,
      }).find((row) => row.label === "直した回数"),
    ).toBeUndefined();
  });

  test("keeps the number of fixes on the CLI, which has no band", () => {
    expect(
      inputFactRows("checks_failed", FACTS, {
        withReason: true,
        bandSaysFixLimit: true,
      }).find((row) => row.label === "直した回数")?.text,
    ).toBe("2回（上限2回）");
  });

  test("gives the number of fixes without the limit when no fix was started for want of budget", () => {
    expect(
      informativeRow("直した回数", {
        ...FACTS,
        fixCount: 1,
        fixNotStarted: true,
      }),
    ).toEqual({ label: "直した回数", text: "1回" });
  });

  test("keeps the cost against its limit when no fix was started for want of budget", () => {
    expect(
      informativeRow("費用", { ...FACTS, fixNotStarted: true })?.text,
    ).toBe("$0.76（上限 $10.00）");
  });

  test("keeps the cost against its limit when the budget left is below the minimum of a fix", () => {
    expect(informativeRow("費用", { ...FACTS, budgetLow: true })?.text).toBe(
      "$0.76（上限 $10.00）",
    );
  });

  test("tells on the CLI why no fix was started", () => {
    expect(
      rowOf("直しを始めなかった理由", { ...FACTS, fixNotStarted: true }),
    ).toEqual({
      label: "直しを始めなかった理由",
      text: "残りの金額が足りませんでした",
    });
  });

  test("has no row about a fix that was not started when one was", () => {
    expect(rowOf("直しを始めなかった理由")).toBeUndefined();
  });

  test("has no such row on the card, where the band says it", () => {
    expect(
      informativeRow("直しを始めなかった理由", {
        ...FACTS,
        fixNotStarted: true,
      }),
    ).toBeUndefined();
  });

  test("leaves out the number of fixes when no fix was made", () => {
    expect(informativeRow("直した回数", NO_CHANGES)).toBeUndefined();
  });

  test("leaves out the changed files when the agent committed nothing and nothing changed", () => {
    expect(
      informativeRow("変えたファイル", NO_CHANGES, "no_commits"),
    ).toBeUndefined();
  });

  test("keeps the changed files of a stop other than no commits, even with none", () => {
    expect(informativeRow("変えたファイル", NO_CHANGES)?.text).toBe(
      "0件（+0 −0）",
    );
  });

  test("keeps the changed files of a stop without commits when some changed", () => {
    expect(informativeRow("変えたファイル", FACTS, "no_commits")?.text).toBe(
      "3件（+120 −14）",
    );
  });

  test("keeps the changed files that could not be read, even without commits", () => {
    expect(
      informativeRow(
        "変えたファイル",
        { ...NO_CHANGES, changes: null },
        "no_commits",
      )?.text,
    ).toBe("読めませんでした");
  });

  test("leaves out the flags row when nothing changed, nothing is uncommitted and nothing is flagged", () => {
    expect(informativeRow("注意が必要な変更", NO_CHANGES)).toBeUndefined();
  });

  test("keeps the flags row when files changed", () => {
    expect(informativeRow("注意が必要な変更", FACTS)).toEqual({
      label: "注意が必要な変更",
      text: "なし",
    });
  });

  test("keeps the flags row when only uncommitted changes exist", () => {
    expect(
      informativeRow("注意が必要な変更", {
        ...NO_CHANGES,
        uncommitted: { paths: ["docs/x.md"], omitted: 0 },
      })?.text,
    ).toBe("なし");
  });

  test("keeps the flags row when only omitted uncommitted paths exist", () => {
    expect(
      informativeRow("注意が必要な変更", {
        ...NO_CHANGES,
        uncommitted: { paths: [], omitted: 2 },
      })?.text,
    ).toBe("なし");
  });

  test("keeps the flags row when a flag exists", () => {
    expect(
      informativeRow("注意が必要な変更", {
        ...NO_CHANGES,
        reviewFlags: [
          { reason: "依存の定義を変えた", paths: ["package.json"] },
        ],
      })?.flags,
    ).toEqual([
      { reason: "依存の定義を変えた", paths: ["package.json"], count: 1 },
    ]);
  });

  test("keeps the flags row when the changed files could not be read", () => {
    expect(
      informativeRow("注意が必要な変更", { ...NO_CHANGES, changes: null })
        ?.text,
    ).toBe("なし");
  });

  test("keeps the flags row when the uncommitted changes could not be read", () => {
    expect(
      informativeRow("注意が必要な変更", { ...NO_CHANGES, uncommitted: null })
        ?.text,
    ).toBe("なし");
  });

  test("keeps the flags row that could not be read", () => {
    expect(
      informativeRow("注意が必要な変更", { ...NO_CHANGES, reviewFlags: null })
        ?.text,
    ).toBe("読めませんでした");
  });

  test("keeps the check that did not pass", () => {
    expect(informativeRow("通らなかった検証", FACTS)?.code).toBe("lint");
  });

  test("keeps the uncommitted changes", () => {
    expect(informativeRow("コミットしていない変更", FACTS)?.paths).toEqual([
      "docs/x.md",
      "docs/y.md",
    ]);
  });

  test("gives no row when the stop has nothing to tell beyond the band", () => {
    expect(
      inputFactRows("no_commits", NO_CHANGES, {
        withReason: false,
        informativeOnly: true,
      }),
    ).toEqual([]);
  });

  test("keeps the single line that says the facts could not be read", () => {
    expect(
      inputFactRows("no_commits", null, {
        withReason: false,
        informativeOnly: true,
      }),
    ).toEqual([{ label: "記録", text: "読めませんでした" }]);
  });

  test("changes nothing for the default, which is what the CLI uses", () => {
    expect(
      inputFactRows("no_commits", NO_CHANGES, { withReason: false }).map(
        (row) => row.label,
      ),
    ).toEqual([
      "直した回数",
      "動いていた時間",
      "費用",
      "変えたファイル",
      "注意が必要な変更",
    ]);
  });
});

describe("the paths of a flag that were left out", () => {
  const flagsOf = (flags: NonNullable<InputFacts["reviewFlags"]>) =>
    rowOf("注意が必要な変更", { ...FACTS, reviewFlags: flags })?.flags;

  test("counts the paths that were left out as well", () => {
    expect(
      flagsOf([{ reason: "r", paths: ["a.ts", "b.ts"], omitted: 3 }])?.[0]
        ?.count,
    ).toBe(5);
  });

  test("says how many paths were left out", () => {
    expect(
      flagsOf([{ reason: "r", paths: ["a.ts"], omitted: 3 }])?.[0]?.more,
    ).toBe("ほか3件");
  });

  test("has no line about the left out paths when none were", () => {
    expect(
      flagsOf([{ reason: "r", paths: ["a.ts"], omitted: 0 }])?.[0],
    ).toEqual({ reason: "r", paths: ["a.ts"], count: 1 });
  });

  test("keeps a path that is named like the line about the left out paths", () => {
    expect(
      flagsOf([{ reason: "r", paths: ["a.ts", "ほか3件"], omitted: 0 }])?.[0]
        ?.count,
    ).toBe(2);
  });

  test("reads the left out paths of a record from before the field, from its last entry", () => {
    expect(flagsOf([{ reason: "r", paths: ["a.ts", "ほか3件"] }])?.[0]).toEqual(
      { reason: "r", paths: ["a.ts"], more: "ほか3件", count: 4 },
    );
  });

  test("reads a record from before the field that left nothing out as it is", () => {
    expect(
      flagsOf([{ reason: "r", paths: ["a.ts", "b.ts"] }])?.[0]?.count,
    ).toBe(2);
  });

  test("reads a record from before the field without paths as it is", () => {
    expect(flagsOf([{ reason: "r", paths: [] }])?.[0]?.count).toBe(0);
  });
});

describe("inputNoteLabel", () => {
  test("tells that the note was sent over MCP", () => {
    expect(inputNoteLabel("mcp")).toBe("補足（MCP から）");
  });

  test.each(["screen", "phone", null, undefined] as const)(
    "is the plain heading for %s",
    (entry) => {
      expect(inputNoteLabel(entry)).toBe("補足");
    },
  );
});
