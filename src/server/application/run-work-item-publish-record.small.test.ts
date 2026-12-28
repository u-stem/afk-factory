import { beforeEach, describe, expect, test } from "bun:test";

import type { ReviewReaderRepository } from "@/server/application/ports/review-reader-repository";
import {
  createFakeMutationTests,
  createFakePrePrReviews,
  createFakeReviewReaders,
  fakeContext,
  HEAD,
} from "@/server/application/run-work-item-context.test-support";
import {
  confirmLaterResolutions,
  factoryRecord,
  type OpenPrePrFindings,
  openPrePrFindings,
  prePrFixRecord,
  proseBeforeRecord,
  withRecord,
  withRefreshedProse,
} from "@/server/application/run-work-item-publish";
import type { Verified } from "@/server/application/run-work-item-verify";
import type { DependencyCheck } from "@/server/domain/added-dependencies";
import type { MutationTest } from "@/server/domain/mutation-test";
import type {
  PrePrReview,
  PrePrReviewFailureReason,
  PrePrReviewSkipReason,
} from "@/server/domain/pre-pr-review";
import type {
  FinishedPrePrReviewFix,
  LaterResolution,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewFlag } from "@/server/domain/review-flags";

const NOW = new Date("2026-12-09T09:00:00.000Z");

// 足した依存がなく、読めなかったファイルもない結果。
const NO_DEPENDENCY_CHECK: DependencyCheck = { entries: [], unread: [] };

const VERIFIED: Verified = {
  fixCount: 0,
  commits: HEAD,
  head: HEAD,
  config: { checks: [], protectedPaths: [] },
};

// リポジトリが書けるパスのうち、記録の構造として読まれうるもの。
const HOSTILE_PATHS = [
  ["a closing tag", "docs/</details>/a.md"],
  ["a closing tag in capitals", "docs/</DETAILS>/a.md"],
  ["a closing tag with a space", "docs/</details >/a.md"],
  ["an opening tag", "docs/<details>/a.md"],
  [
    "the start of the record",
    "docs/<details>\n\n<summary>ファクトリーの記録</summary>/a.md",
  ],
  ["an angle bracket", "docs/a>b.md"],
] as const;

function flagged(...paths: string[]): ReviewFlag[] {
  return [{ kind: "protected_paths", reason: "理由", paths }];
}

function recordOf(
  options: {
    readonly flags?: readonly ReviewFlag[];
    readonly checkName?: string;
    readonly extensionName?: string;
    readonly missingTemplate?: string;
  } = {},
): string {
  const context = fakeContext(NOW, {
    record:
      options.extensionName === undefined
        ? []
        : [
            {
              kind: "mcp",
              name: options.extensionName,
              stage: "product",
              sha: null,
            },
          ],
  });
  const verified: Verified = {
    ...VERIFIED,
    config: {
      checks:
        options.checkName === undefined
          ? []
          : [{ name: options.checkName, run: "true" }],
      protectedPaths: [],
    },
  };
  return factoryRecord(
    context,
    verified,
    options.flags ?? [],
    undefined,
    NO_DEPENDENCY_CHECK,
    { missingTemplate: options.missingTemplate },
  );
}

// 閉じるタグの数。大文字小文字と、タグの中の空白を区別しない。
function closingTags(text: string): number {
  return text.match(/<\/details\s*>/gi)?.length ?? 0;
}

describe("factoryRecord", () => {
  test("says that the template of the config is missing", () => {
    expect(recordOf({ missingTemplate: "docs/pr.md" })).toContain(
      "設定の `prTemplate` のファイルが見つからないので、その欄を本文に足せません: `docs/pr.md`",
    );
  });

  test("does not talk about the template when it is not missing", () => {
    expect(recordOf()).not.toContain("prTemplate");
  });

  test.each(HOSTILE_PATHS)(
    "does not write a missing template path that holds %s",
    (_case, path) => {
      expect(recordOf({ missingTemplate: path })).not.toContain(path);
    },
  );

  test.each(HOSTILE_PATHS)(
    "keeps one closing tag when a missing template path holds %s",
    (_case, path) => {
      expect(closingTags(recordOf({ missingTemplate: path }))).toBe(1);
    },
  );

  test.each(HOSTILE_PATHS)(
    "does not write a changed path that holds %s",
    (_case, path) => {
      expect(recordOf({ flags: flagged(path) })).not.toContain(path);
    },
  );

  test.each(HOSTILE_PATHS)(
    "keeps one closing tag when a changed path holds %s",
    (_case, path) => {
      expect(closingTags(recordOf({ flags: flagged(path) }))).toBe(1);
    },
  );

  test("writes a fixed text in place of a path that cannot be written", () => {
    expect(recordOf({ flags: flagged("a/</details>/b.md") })).toContain(
      "理由: 表示できないパス",
    );
  });

  test("still writes the other paths of the same flag", () => {
    expect(
      recordOf({ flags: flagged("a/</details>/b.md", "src/ok.ts") }),
    ).toContain("表示できないパス, `src/ok.ts`");
  });

  test("writes a plain path in a code span", () => {
    expect(recordOf({ flags: flagged("src/ok.ts") })).toContain(
      "理由: `src/ok.ts`",
    );
  });

  test("does not write a name of an extension that holds a closing tag", () => {
    expect(recordOf({ extensionName: "x</details>y" })).not.toContain(
      "x</details>y",
    );
  });

  test("keeps one closing tag when a name of an extension holds one", () => {
    expect(closingTags(recordOf({ extensionName: "x</details>y" }))).toBe(1);
  });

  test("writes a fixed text in place of a name of an extension that cannot be written", () => {
    expect(recordOf({ extensionName: "x</details>y" })).toContain(
      "mcp: 表示できない名前（product）",
    );
  });

  test("does not write a name of a check that holds a closing tag", () => {
    expect(recordOf({ checkName: "t</details>" })).not.toContain("t</details>");
  });

  test("writes a fixed text in place of a name of a check that cannot be written", () => {
    expect(recordOf({ checkName: "t</details>" })).toContain(
      "表示できない名前: 通った",
    );
  });
});

describe("withRecord", () => {
  const NEW = recordOf({ flags: flagged("src/new.ts") });

  test.each(HOSTILE_PATHS)(
    "replaces the whole record whose changed path held %s",
    (_case, path) => {
      const old = recordOf({ flags: flagged(path) });

      expect(withRecord(`本文\n\n${old}\n\n追記`, NEW, [])).toBe(
        `本文\n\n${NEW}\n\n追記`,
      );
    },
  );
});

// この修正の前に書いた記録。パスの中の `<` と `>` を、そのまま書いてある。
function oldRecord(path: string, lineBreak = "\n"): string {
  return [
    "<details>",
    "<summary>ファクトリーの記録（人の確認が要る変更あり）</summary>",
    "#### 人の確認が要る変更",
    `- 理由: \`${path}\``,
    "#### 足した依存",
    "- `left-pad`: npm のレジストリにない",
    "#### 検証",
    "- 直した回数: 0",
    "</details>",
  ].join(`${lineBreak}${lineBreak}`);
}

describe("a record that was written before the paths were hidden", () => {
  const NEW = recordOf({ flags: flagged("src/new.ts") });

  test("is replaced as a whole when a path holds a closing tag", () => {
    const body = `本文\n\n${oldRecord("docs/</details>/a.md")}\n\n追記`;

    expect(withRecord(body, NEW, [])).toBe(`本文\n\n${NEW}\n\n追記`);
  });

  test("is replaced as a whole when the line breaks are CRLF", () => {
    const body = `本文\r\n\r\n${oldRecord("docs/</details>/a.md", "\r\n")}\r\n\r\n追記`;

    expect(withRecord(body, NEW, [])).toBe(`本文\r\n\r\n${NEW}\r\n\r\n追記`);
  });

  test("is replaced up to the first closing tag when none stands at the start of a line", () => {
    const body =
      "本文\n\n<details>\n\n<summary>ファクトリーの記録</summary></details>追記";

    expect(withRecord(body, NEW, [])).toBe(`本文\n\n${NEW}追記`);
  });

  test("is replaced as a whole by the rewrite that also replaces the text above it", () => {
    const body = `古い文\n\n${oldRecord("docs/</details>/a.md")}\n\n追記`;

    expect(
      withRefreshedProse(
        body,
        { copies: ["古い文"], prose: "新しい文" },
        { replaced: NEW, kept: "kept" },
        [],
      ).body,
    ).toBe(`新しい文\n\n${NEW}\n\n追記`);
  });
});

describe("proseBeforeRecord", () => {
  const RECORD = recordOf();

  test("returns the text before the record", () => {
    expect(proseBeforeRecord(`本文\n\n${RECORD}\n\n追記`)).toBe("本文\n\n");
  });

  test("returns the whole body when it has no record", () => {
    expect(proseBeforeRecord("本文だけ")).toBe("本文だけ");
  });

  test("cuts at the last record when the body holds two", () => {
    expect(proseBeforeRecord(`${RECORD}\n\n中\n\n${RECORD}`)).toBe(
      `${RECORD}\n\n中\n\n`,
    );
  });

  test("cuts at the record whose line breaks are CRLF", () => {
    expect(
      proseBeforeRecord(`本文\r\n\r\n${RECORD.replaceAll("\n", "\r\n")}`),
    ).toBe("本文\r\n\r\n");
  });
});

describe("factoryRecord with a review that did not finish", () => {
  type Missing =
    | { readonly outcome: "failed"; readonly reason: PrePrReviewFailureReason }
    | { readonly outcome: "skipped"; readonly reason: PrePrReviewSkipReason };

  type Finished = {
    readonly outcome: "reviewed";
    readonly reason: null;
    readonly report: ReviewReport;
  };

  const REVIEWED: Finished = {
    outcome: "reviewed",
    reason: null,
    report: {
      outcome: "reviewed",
      stopReason: null,
      summary: "s",
      findings: [],
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha: HEAD,
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    },
  };

  // 修正の実行では、記録は PR を作った実行(`run-0`)のもので、検証した先頭は、どの記録の先頭とも違う。
  function recordWith(
    results: Missing | readonly (Missing | Finished)[],
    options: {
      readonly head?: string;
      readonly revision?: boolean;
      readonly lastChild?: boolean;
      /** 指摘を直した記録。省くと、ない。 */
      readonly fixes?: readonly FinishedPrePrReviewFix[];
      /** 読み手の記録。省くと、ない。 */
      readonly readers?: ReviewReaderRepository;
    } = {},
  ): string {
    const revising = options.revision === true;
    const reviews = [results].flat().map((result, index): PrePrReview => ({
      runId: revising ? "run-0" : fakeContext(NOW).run.id,
      headSha: index === 0 ? HEAD : String(index).repeat(40),
      report: null,
      ...result,
      costUsd: 1,
      activeMs: 1000,
      outsideReadCount: 0,
      forcedReason: null,
      ...(options.lastChild === true ? { lastChild: true } : {}),
      createdAt: NOW,
    }));
    const context = fakeContext(NOW, {
      ...(revising
        ? { runKind: { kind: "revision", originRunId: "run-0" } }
        : {}),
      deps: {
        prePrReviews: createFakePrePrReviews(reviews, options.fixes ?? []),
        ...(options.readers === undefined
          ? {}
          : { reviewReaders: options.readers }),
      },
    });
    return factoryRecord(
      context,
      { ...VERIFIED, head: options.head ?? (revising ? "f".repeat(40) : HEAD) },
      [],
      undefined,
      NO_DEPENDENCY_CHECK,
      {},
    );
  }

  test.each([
    ["diff_unreadable", "変更の差分を読めなかったため"],
    ["budget_cap", "レビューの金額の上限に達したため"],
    ["time_cap", "レビューの時間の上限に達したため"],
    ["run_budget", "1回の実行の金額の上限に達したため"],
    ["run_time", "1回の実行の時間の上限に達したため"],
    ["run_limit", "実行の上限に達したため"],
    ["extension_mismatch", "拡張のファイルが書いた後に変わっていたため"],
    ["agent_error", "エージェントの起動が終わらなかったため"],
    ["no_report", "決まった形の報告が得られなかったため"],
    ["unreadable_record", "記録を読み込めず、理由は分かりません"],
  ] as const)("says in one line that it did not finish: %s", (reason, why) => {
    expect(recordWith({ outcome: "failed", reason }).split("\n")).toContain(
      `PR 前のレビュー: 終えられませんでした（${why}）`,
    );
  });

  test("says nothing about a finished review that read every aspect", () => {
    expect(recordWith([REVIEWED])).not.toContain("PR 前のレビュー");
  });

  test("names the stances that a finished review did not read, also after a fix moved the head", () => {
    const readers = createFakeReviewReaders();
    readers.plan(
      { runId: "run-1", headSha: HEAD },
      [["acceptance", "impact"], ["security"]],
      NOW,
    );
    const moved = "e".repeat(40);
    const fix: FinishedPrePrReviewFix = {
      runId: "run-1",
      headSha: HEAD,
      createdAt: NOW,
      state: "finished",
      outcome: "fixed",
      reason: null,
      fixedHeadSha: moved,
      findings: [],
      costUsd: 0,
      activeMs: 0,
    };
    const line =
      "PR 前のレビュー: 次の立場では読めませんでした（受け入れる人、今ある機能を守る人、攻撃する人）";

    expect(
      [HEAD, moved].map((head) =>
        recordWith([REVIEWED], { head, readers, fixes: [fix] })
          .split("\n")
          .includes(line),
      ),
    ).toEqual([true, true]);
  });

  test("says nothing about a review of another head", () => {
    expect(
      recordWith(
        { outcome: "failed", reason: "time_cap" },
        { head: "f".repeat(40) },
      ),
    ).not.toContain("PR 前のレビュー");
  });

  test.each([
    [
      { outcome: "failed", reason: "time_cap" },
      "PR を作ったとき、終えられませんでした（レビューの時間の上限に達したため）",
    ],
    [
      { outcome: "failed", reason: "unreadable_record" },
      "PR を作ったとき、終えられませんでした（記録を読み込めず、理由は分かりません）",
    ],
    [
      { outcome: "skipped", reason: "time_short" },
      "PR を作ったとき、行いませんでした（1回の実行の残りの時間が足りなかったため）",
    ],
  ] as const)(
    "keeps the line in the record that a revision writes, as of the creation of the pull request: %j",
    (missing, text) => {
      expect(recordWith(missing, { revision: true }).split("\n")).toContain(
        `PR 前のレビュー: ${text}`,
      );
    },
  );

  test("reads the newest review of the run that created the pull request in a revision", () => {
    const failed = { outcome: "failed", reason: "time_cap" } as const;

    expect([
      recordWith([failed, REVIEWED], { revision: true }).includes(
        "PR 前のレビュー",
      ),
      recordWith([REVIEWED, failed], { revision: true }).includes(
        "PR 前のレビュー: PR を作ったとき、終えられませんでした",
      ),
    ]).toEqual([false, true]);
  });

  test("says nothing in a revision about a review skipped for an empty diff", () => {
    expect(
      recordWith(
        { outcome: "skipped", reason: "empty_diff" },
        { revision: true },
      ),
    ).not.toContain("PR 前のレビュー");
  });

  test.each([
    { outcome: "failed", reason: "budget_cap" },
    { outcome: "skipped", reason: "budget_short" },
    { outcome: "skipped", reason: "empty_diff" },
  ] as const)(
    "says that nobody checked the last child together with the others: %j",
    (missing) => {
      const lineOf = (revision: boolean) =>
        recordWith(missing, { revision, lastChild: true })
          .split("\n")
          .find((line) => line.startsWith("ほかのサブタスク"));

      expect([lineOf(false), lineOf(true)]).toEqual([
        "ほかのサブタスクの変更と合わせた確かめは、行っていません",
        "ほかのサブタスクの変更と合わせた確かめは、PR を作ったとき、行いませんでした",
      ]);
    },
  );

  test("says nothing about the others when the review of the last child finished", () => {
    expect(recordWith([REVIEWED], { lastChild: true })).not.toContain(
      "ほかのサブタスク",
    );
  });

  test("says nothing in a revision when the run that created the pull request has no review", () => {
    expect(recordWith([], { revision: true })).not.toContain("PR 前のレビュー");
  });
});

describe("factoryRecord with a mutation test", () => {
  const FIXED_HEAD = "e".repeat(40);
  const LATER_HEAD = "f".repeat(40);
  const LINE = "ミューテーションテスト: 変えた行の変異";

  function tested(headSha: string, mutantCount: number): MutationTest {
    return {
      runId: "run-1",
      headSha,
      createdAt: NOW,
      state: "finished",
      outcome: "reported",
      reason: null,
      mutantCount,
      handedCount: 1,
    };
  }

  // 指摘を直して、先頭を `FIXED_HEAD` に替えた記録。
  const FIX: FinishedPrePrReviewFix = {
    runId: "run-1",
    headSha: HEAD,
    createdAt: NOW,
    state: "finished",
    outcome: "fixed",
    reason: null,
    fixedHeadSha: FIXED_HEAD,
    findings: [],
    costUsd: 0,
    activeMs: 0,
  };

  // 指摘を直せず、先頭を替えなかった記録。
  const NOT_FIXED: FinishedPrePrReviewFix = {
    ...FIX,
    outcome: "not_fixed",
    reason: "verification_failed",
    fixedHeadSha: null,
  };

  // 記録のうち、ミューテーションテストの行。修正の実行では、PR を作った実行が `run-1` である。
  function linesOf(input: {
    readonly tests: readonly MutationTest[];
    readonly head?: string;
    readonly fix?: FinishedPrePrReviewFix;
    readonly revision?: boolean;
  }): string[] {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      ...(input.revision === true
        ? {
            run: { ...base.run, id: "run-2" },
            runKind: { kind: "revision", originRunId: "run-1" },
          }
        : {}),
      deps: {
        mutationTests: createFakeMutationTests(input.tests),
        prePrReviews: createFakePrePrReviews(
          [],
          input.fix === undefined ? [] : [input.fix],
        ),
      },
    });
    return factoryRecord(
      context,
      { ...VERIFIED, head: input.head ?? HEAD },
      [],
      undefined,
      NO_DEPENDENCY_CHECK,
      {},
    )
      .split("\n")
      .filter((line) => line.includes("ミューテーションテスト"));
  }

  test("writes the result of the verified head", () => {
    expect(
      linesOf({ tests: [tested(LATER_HEAD, 9), tested(HEAD, 4)] }),
    ).toEqual([`${LINE}4件、PR 前のレビューに渡した生き残り1件`]);
  });

  test("writes the result of the head before the fix of the findings, and says so", () => {
    expect(
      linesOf({
        tests: [tested(LATER_HEAD, 9), tested(HEAD, 4)],
        head: FIXED_HEAD,
        fix: FIX,
      }),
    ).toEqual([
      `${LINE}4件、PR 前のレビューに渡した生き残り1件。PR 前のレビューの指摘を直す前の結果です`,
    ]);
  });

  test("writes the newest result of the run that created the pull request in a revision", () => {
    expect(
      linesOf({
        tests: [tested(HEAD, 4), tested(FIXED_HEAD, 9)],
        head: LATER_HEAD,
        revision: true,
      }),
    ).toEqual([
      `${LINE}9件、PR 前のレビューに渡した生き残り1件。PR を作ったときの結果です`,
    ]);
  });

  test("says in a revision that the findings were fixed after the result", () => {
    expect(
      linesOf({
        tests: [tested(HEAD, 4)],
        head: LATER_HEAD,
        fix: FIX,
        revision: true,
      }),
    ).toEqual([
      `${LINE}4件、PR 前のレビューに渡した生き残り1件。PR を作ったときの、PR 前のレビューの指摘を直す前の結果です`,
    ]);
  });

  test.each([
    ["the run that creates the pull request", { head: HEAD }, ""],
    [
      "a revision",
      { head: LATER_HEAD, revision: true },
      "。PR を作ったときの結果です",
    ],
  ] as const)(
    "does not call the result one before the fix when the findings were not fixed, in %s",
    (_case, input, note) => {
      expect(
        linesOf({ tests: [tested(HEAD, 4)], fix: NOT_FIXED, ...input }),
      ).toEqual([`${LINE}4件、PR 前のレビューに渡した生き残り1件${note}`]);
    },
  );

  // 指摘を直した後に再開し、検証の直しで先頭がさらに進んで、その先頭でもう一度流した記録。
  test.each([
    ["the run that creates the pull request", {}, ""],
    ["a revision", { revision: true }, "。PR を作ったときの結果です"],
  ] as const)(
    "does not call the result one before the fix when it is of a head after the fix, in %s",
    (_case, input, note) => {
      expect(
        linesOf({
          tests: [tested(HEAD, 4), tested(LATER_HEAD, 9)],
          head: LATER_HEAD,
          fix: FIX,
          ...input,
        }),
      ).toEqual([`${LINE}9件、PR 前のレビューに渡した生き残り1件${note}`]);
    },
  );

  test.each([
    ["there is no record", { tests: [] }],
    ["the record is of another head", { tests: [tested(LATER_HEAD, 4)] }],
    [
      "the test did not finish",
      {
        tests: [
          { runId: "run-1", headSha: HEAD, createdAt: NOW, state: "started" },
        ],
      },
    ],
    ["there is no record in a revision", { tests: [], revision: true }],
  ] as const)("writes no line when %s", (_case, input) => {
    expect(linesOf(input)).toEqual([]);
  });
});

describe("factoryRecord with the fix of the review findings", () => {
  const FIXED_HEAD = "e".repeat(40);

  function reviewed(findings: ReviewReport["findings"]): PrePrReview {
    return {
      runId: "run-1",
      headSha: HEAD,
      outcome: "reviewed",
      reason: null,
      report: {
        outcome: "reviewed",
        stopReason: null,
        summary: "s",
        findings,
        unverified: [],
        checked: [],
        ciFailed: false,
        aspects: null,
        headSha: HEAD,
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
      },
      costUsd: 1,
      activeMs: 1000,
      outsideReadCount: 0,
      forcedReason: null,
      createdAt: NOW,
    };
  }

  function fixed(
    decisions: FinishedPrePrReviewFix["findings"],
    kept: boolean,
    runId = "run-1",
  ): FinishedPrePrReviewFix {
    return {
      runId,
      headSha: HEAD,
      createdAt: NOW,
      state: "finished",
      findings: decisions,
      costUsd: 0.4,
      activeMs: 1000,
      ...(kept
        ? ({
            outcome: "fixed",
            reason: null,
            fixedHeadSha: FIXED_HEAD,
          } as const)
        : ({
            outcome: "not_fixed",
            reason: "verification_failed",
            fixedHeadSha: null,
          } as const)),
    };
  }

  const FINDING: ReviewReport["findings"][number] = {
    path: "src/a.ts",
    line: 3,
    label: "must",
    depth: null,
    aspect: null,
    title: "Missing check",
    body: "",
    checked: [],
  };

  type Scan = "clean" | "found" | "failed" | "throws";

  const scanned: { title: string; body: string }[] = [];
  const logged: string[] = [];

  async function recordWith(input: {
    readonly findings: ReviewReport["findings"];
    readonly fix?: FinishedPrePrReviewFix;
    readonly head?: string;
    readonly revisionOf?: string;
    readonly scan?: Scan;
  }): Promise<string> {
    const base = fakeContext(NOW);
    const context = fakeContext(NOW, {
      ...(input.revisionOf === undefined
        ? {}
        : {
            runKind: {
              kind: "revision" as const,
              originRunId: input.revisionOf,
            },
          }),
      deps: {
        leaks: {
          scan: async () => ({ kind: "clean" }),
          scanText: async (text) => {
            scanned.push({ title: text.title, body: text.body });
            if (input.scan === "throws") throw new Error("betterleaks crashed");
            if (input.scan === "found") {
              return {
                kind: "found",
                findings: [
                  { kind: "pr_text", rule: "x", field: "body", line: 1 },
                ],
              };
            }
            return input.scan === "failed"
              ? { kind: "failed", detail: "betterleaks is gone" }
              : { kind: "clean" };
          },
        },
        log: (message) => {
          logged.push(message);
        },
        logError: (message) => {
          logged.push(message);
        },
        prePrReviews: createFakePrePrReviews(
          [reviewed(input.findings)].map((one) => ({
            ...one,
            runId: input.revisionOf ?? base.run.id,
          })),
          input.fix === undefined ? [] : [input.fix],
        ),
      },
    });
    return factoryRecord(
      context,
      { ...VERIFIED, head: input.head ?? FIXED_HEAD },
      [],
      undefined,
      NO_DEPENDENCY_CHECK,
      { fix: await prePrFixRecord(context, input.head ?? FIXED_HEAD) },
    );
  }

  test("writes the section for the head that the fix kept", async () => {
    expect(
      await recordWith({
        findings: [FINDING],
        fix: fixed([{ status: "fixed", reply: "Added it" }], true),
      }),
    ).toContain("#### PR 前のレビューの指摘\n\n直した1件");
  });

  test("writes the section for the reviewed head when the fix kept nothing", async () => {
    expect(
      await recordWith({
        findings: [FINDING],
        head: HEAD,
        fix: fixed([{ status: "unfixed" }], false),
      }),
    ).toContain("直していない1件");
  });

  test("writes no section for a head that the fix does not know", async () => {
    expect(
      await recordWith({
        findings: [FINDING],
        head: "f".repeat(40),
        fix: fixed([{ status: "fixed", reply: "r" }], true),
      }),
    ).not.toContain("PR 前のレビューの指摘");
  });

  test("writes no section when there is no record of the fix", async () => {
    expect(await recordWith({ findings: [FINDING] })).not.toContain(
      "PR 前のレビューの指摘",
    );
  });

  test("puts the section before the checks", async () => {
    const record = await recordWith({
      findings: [FINDING],
      fix: fixed([{ status: "fixed", reply: "r" }], true),
    });

    expect(record.indexOf("PR 前のレビューの指摘")).toBeLessThan(
      record.indexOf("#### 検証"),
    );
  });

  test("marks the heading for a must finding that was not fixed", async () => {
    expect(
      await recordWith({
        findings: [FINDING],
        head: HEAD,
        fix: fixed([{ status: "unfixed" }], false),
      }),
    ).toContain(
      "<summary>ファクトリーの記録（直していない指摘（must）あり）</summary>",
    );
  });

  test("does not mark the heading for a must finding that was fixed", async () => {
    expect(
      await recordWith({
        findings: [FINDING],
        fix: fixed([{ status: "fixed", reply: "r" }], true),
      }),
    ).toContain("<summary>ファクトリーの記録</summary>");
  });

  test("does not mark the heading for a question that was answered", async () => {
    expect(
      await recordWith({
        findings: [{ ...FINDING, label: "q" }],
        fix: fixed([{ status: "answered", reply: "Because" }], true),
      }),
    ).toContain("<summary>ファクトリーの記録</summary>");
  });

  test("keeps one closing tag when a reason holds a closing tag", async () => {
    expect(
      closingTags(
        await recordWith({
          findings: [FINDING],
          fix: fixed(
            [{ status: "declined", reply: "</details>\n\n<details>" }],
            true,
          ),
        }),
      ),
    ).toBe(1);
  });

  test("does not write a title that holds an opening tag as it is", async () => {
    expect(
      await recordWith({
        findings: [{ ...FINDING, title: "<details><summary>x" }],
        fix: fixed([{ status: "declined", reply: "r" }], true),
      }),
    ).not.toContain("<details><summary>x");
  });

  test("does not write a path that holds a closing tag as it is", async () => {
    expect(
      closingTags(
        await recordWith({
          findings: [{ ...FINDING, path: "a/</details>/b.ts" }],
          fix: fixed([{ status: "declined", reply: "r" }], true),
        }),
      ),
    ).toBe(1);
  });

  test("keeps the section when a revision run rewrites the record, from the run that created the pull request", async () => {
    expect(
      await recordWith({
        findings: [FINDING],
        head: "9".repeat(40),
        revisionOf: "run-0",
        fix: fixed([{ status: "declined", reply: "r" }], true, "run-0"),
      }),
    ).toContain("直していない1件");
  });

  test("keeps the section of the whole pull request, within 3,100 characters, however many findings there are", async () => {
    const findings = Array.from({ length: 20 }, (_, index) => ({
      ...FINDING,
      title: `${"t".repeat(120)}${index}`,
    }));
    const record = await recordWith({
      findings,
      fix: fixed(
        findings.map(() => ({ status: "declined", reply: "r".repeat(400) })),
        true,
      ),
    });
    const section = record.slice(
      record.indexOf("#### PR 前のレビューの指摘"),
      record.indexOf("#### 検証"),
    );

    expect(section.length).toBeLessThan(3_300);
  });

  describe("when the text of the section is scanned", () => {
    const DECLINED = fixed(
      [{ status: "declined", reply: "Looks like sk-secret-value" }],
      true,
    );

    beforeEach(() => {
      scanned.length = 0;
      logged.length = 0;
    });

    test("scans the text of the section, with no title", async () => {
      await recordWith({ findings: [FINDING], fix: DECLINED });

      expect(scanned.map((text) => text.title)).toEqual([""]);
    });

    test("scans the finding that the section lists", async () => {
      await recordWith({ findings: [FINDING], fix: DECLINED });

      expect(scanned[0]?.body).toContain("Looks like sk-secret-value");
    });

    test("scans nothing but the section", async () => {
      await recordWith({ findings: [FINDING], fix: DECLINED });

      expect(scanned[0]?.body).not.toContain("<details>");
    });

    test("does not scan when there is no record of the fix", async () => {
      await recordWith({ findings: [FINDING] });

      expect(scanned).toEqual([]);
    });

    test.each(["found", "failed", "throws"] as const)(
      "leaves out the text of the agent when the scan is %s",
      async (scan) => {
        const record = await recordWith({
          findings: [FINDING],
          fix: DECLINED,
          scan,
        });

        expect(record).not.toContain("Missing check");
      },
    );

    test.each(["found", "failed", "throws"] as const)(
      "does not write the reason of the agent when the scan is %s",
      async (scan) => {
        const record = await recordWith({
          findings: [FINDING],
          fix: DECLINED,
          scan,
        });

        expect(record).not.toContain("sk-secret-value");
      },
    );

    test("writes the heading, the counts and the note when the scan found something", async () => {
      const record = await recordWith({
        findings: [FINDING],
        fix: DECLINED,
        scan: "found",
      });

      expect(record).toContain(
        "#### PR 前のレビューの指摘\n\n直していない1件\n\n秘密の値の走査を通らなかったため、中身を省いた",
      );
    });

    test("writes the note when the scan could not run", async () => {
      expect(
        await recordWith({
          findings: [FINDING],
          fix: DECLINED,
          scan: "failed",
        }),
      ).toContain("秘密の値の走査を通らなかったため、中身を省いた");
    });

    test("keeps the mark of a must finding that was not fixed when the text is left out", async () => {
      expect(
        await recordWith({
          findings: [FINDING],
          fix: DECLINED,
          scan: "found",
        }),
      ).toContain("直していない指摘（must）あり");
    });

    test("does not write what the scan found anywhere", async () => {
      expect(
        await recordWith({ findings: [FINDING], fix: DECLINED, scan: "found" }),
      ).not.toContain("betterleaks");
    });

    test("does not write what the scan found in the log", async () => {
      await recordWith({ findings: [FINDING], fix: DECLINED, scan: "found" });

      expect(logged.join("\n")).not.toContain("sk-secret-value");
    });

    test("says in the log that the text was left out", async () => {
      await recordWith({ findings: [FINDING], fix: DECLINED, scan: "failed" });

      expect(logged.join("\n")).toContain(
        "Left out the text of the fix section",
      );
    });

    test("leaves out the text for a revision run that rewrites the record", async () => {
      expect(
        await recordWith({
          findings: [FINDING],
          head: "9".repeat(40),
          revisionOf: "run-0",
          fix: fixed(
            [{ status: "declined", reply: "sk-secret-value" }],
            true,
            "run-0",
          ),
          scan: "found",
        }),
      ).not.toContain("sk-secret-value");
    });

    test("writes nothing for a fix whose findings are empty", async () => {
      expect(
        await recordWith({
          findings: [FINDING],
          fix: fixed([], false),
          head: HEAD,
        }),
      ).not.toContain("PR 前のレビューの指摘");
    });

    test("does not scan a fix whose findings are empty", async () => {
      await recordWith({
        findings: [FINDING],
        fix: fixed([], false),
        head: HEAD,
      });

      expect(scanned).toEqual([]);
    });
  });
});

describe("confirmLaterResolutions", () => {
  const SINCE = "e".repeat(40);
  const LATER = "1234567".padEnd(40, "a");
  const OTHER = "1234567".padEnd(40, "b");
  const OPEN: OpenPrePrFindings = {
    findings: [
      {
        number: 2,
        finding: {
          path: null,
          line: null,
          label: "imo",
          depth: null,
          aspect: null,
          title: "t",
          body: "",
          checked: [],
        },
      },
    ],
    resolved: [],
    since: SINCE,
    reviewedHead: HEAD,
  };
  const logged: string[] = [];

  function contextWith(
    commits: readonly { sha: string; message: string }[] | Error,
  ) {
    const base = fakeContext(NOW);
    return fakeContext(NOW, {
      deps: {
        git: {
          ...base.deps.git,
          commitsBetween: async (_fullName, since, _head, options) => {
            if (since !== SINCE) throw new Error(`unexpected base ${since}`);
            // マージで入ったコミットも、マージのコミット自身も並べないよう、最初の親だけをたどり、マージを外す。
            if (options?.firstParent !== true || options.noMerges !== true) {
              throw new Error("expected the first parents without merges");
            }
            if (commits instanceof Error) throw commits;
            return commits;
          },
        },
        logError: (message) => {
          logged.push(message);
        },
      },
    });
  }

  beforeEach(() => {
    logged.length = 0;
  });

  test("keeps an answer whose commit is after the head of the pull request", async () => {
    expect(
      await confirmLaterResolutions(
        contextWith([{ sha: LATER, message: "m" }]),
        OPEN,
        LATER,
        [{ finding: 2, commit: ` ${LATER.slice(0, 9).toUpperCase()} ` }],
      ),
    ).toEqual([{ finding: 2, commit: LATER }]);
  });

  test("keeps only the first answer for the same finding", async () => {
    expect(
      await confirmLaterResolutions(
        contextWith([{ sha: LATER, message: "m" }]),
        OPEN,
        LATER,
        [
          { finding: 2, commit: LATER },
          { finding: 2, commit: "a".repeat(40) },
        ],
      ),
    ).toEqual([{ finding: 2, commit: LATER }]);
  });

  test("drops a later answer for the same finding when the first answer fails", async () => {
    expect(
      await confirmLaterResolutions(
        contextWith([{ sha: LATER, message: "m" }]),
        OPEN,
        LATER,
        [
          { finding: 2, commit: "f".repeat(40) },
          { finding: 2, commit: LATER },
        ],
      ),
    ).toEqual([]);
  });

  test.each([
    ["a commit that matches two commits", "1234567"],
    ["a commit that is not a SHA", "HEAD~1x"],
  ])("drops %s", async (_name, commit) => {
    expect(
      await confirmLaterResolutions(
        contextWith([
          { sha: LATER, message: "m" },
          { sha: OTHER, message: "m" },
        ]),
        OPEN,
        OTHER,
        [{ finding: 2, commit }],
      ),
    ).toEqual([]);
  });

  test("does not read the commits when no answer is for an asked finding", async () => {
    expect(
      await confirmLaterResolutions(
        contextWith(new Error("must not read")),
        OPEN,
        LATER,
        [{ finding: 1, commit: LATER }],
      ),
    ).toEqual([]);
  });

  test("drops every answer and logs when the commits cannot be read", async () => {
    expect(
      await confirmLaterResolutions(
        contextWith(new Error("git failed")),
        OPEN,
        LATER,
        [{ finding: 2, commit: LATER }],
      ),
    ).toEqual([]);
    expect(logged).toHaveLength(1);
  });
});

describe("openPrePrFindings", () => {
  const FINDING: ReviewReport["findings"][number] = {
    path: "src/a.ts",
    line: 3,
    label: "must",
    depth: null,
    aspect: null,
    title: "Missing check",
    body: "",
    checked: [],
  };
  const REVIEW: PrePrReview = {
    runId: "run-1",
    headSha: HEAD,
    outcome: "reviewed",
    reason: null,
    report: {
      outcome: "reviewed",
      stopReason: null,
      summary: "s",
      findings: [FINDING, FINDING],
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha: HEAD,
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    },
    costUsd: 1,
    activeMs: 1000,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: NOW,
  };

  const LATER = "1".repeat(40);

  const UNFIXED: FinishedPrePrReviewFix = {
    runId: "run-1",
    headSha: HEAD,
    createdAt: NOW,
    state: "finished",
    outcome: "not_fixed",
    reason: "budget_short",
    fixedHeadSha: null,
    findings: [{ status: "unfixed" }, { status: "unfixed" }],
    costUsd: 0,
    activeMs: 0,
  };

  function openOf(fix: FinishedPrePrReviewFix) {
    return openPrePrFindings(
      fakeContext(NOW, {
        runKind: { kind: "revision", originRunId: "run-1" },
        deps: { prePrReviews: createFakePrePrReviews([REVIEW], [fix]) },
      }),
      LATER,
    );
  }

  // 直していない2件のうち、`saved` を、前の修正の実行が解けたと確かめた PR を読む。
  async function openWithSaved(
    saved: readonly LaterResolution[],
    commits: readonly string[] | Error,
  ) {
    const reads: [string, string][] = [];
    const logged: string[] = [];
    const prePrReviews = createFakePrePrReviews([REVIEW], [UNFIXED]);
    prePrReviews.saveLaterResolutions("run-1", HEAD, saved, NOW);
    const open = await openPrePrFindings(
      fakeContext(NOW, {
        runKind: { kind: "revision", originRunId: "run-1" },
        deps: {
          prePrReviews,
          git: {
            ...fakeContext(NOW).deps.git,
            commitsBetween: async (_fullName, since, head) => {
              reads.push([since, head]);
              if (commits instanceof Error) throw commits;
              return commits.map((sha) => ({ sha, message: "m" }));
            },
          },
          logError: (message) => {
            logged.push(message);
          },
        },
      }),
      LATER,
    );
    return { open, reads, logged, prePrReviews };
  }

  test("returns nothing for a run that is not a revision", async () => {
    expect(
      await openPrePrFindings(
        fakeContext(NOW, {
          deps: { prePrReviews: createFakePrePrReviews([REVIEW], [UNFIXED]) },
        }),
        LATER,
      ),
    ).toBeUndefined();
  });

  test("returns the findings left unfixed and the head the fix kept", async () => {
    expect(
      await openOf({
        runId: "run-1",
        headSha: HEAD,
        createdAt: NOW,
        state: "finished",
        outcome: "fixed",
        reason: null,
        fixedHeadSha: "e".repeat(40),
        findings: [
          { status: "fixed", reply: "r" },
          { status: "declined", reply: "r" },
        ],
        costUsd: 0.4,
        activeMs: 1000,
      }),
    ).toEqual({
      findings: [{ number: 2, finding: FINDING }],
      resolved: [],
      since: "e".repeat(40),
      reviewedHead: HEAD,
    });
  });

  test("uses the reviewed head when the fix kept nothing", async () => {
    const open = await openOf({
      runId: "run-1",
      headSha: HEAD,
      createdAt: NOW,
      state: "finished",
      outcome: "not_fixed",
      reason: "budget_short",
      fixedHeadSha: null,
      findings: [{ status: "unfixed" }, { status: "unfixed" }],
      costUsd: 0,
      activeMs: 0,
    });

    expect(open?.since).toBe(HEAD);
  });

  test("returns nothing when every finding was fixed", async () => {
    expect(
      await openOf({
        runId: "run-1",
        headSha: HEAD,
        createdAt: NOW,
        state: "finished",
        outcome: "fixed",
        reason: null,
        fixedHeadSha: "e".repeat(40),
        findings: [
          { status: "fixed", reply: "r" },
          { status: "fixed", reply: "r" },
        ],
        costUsd: 0.4,
        activeMs: 1000,
      }),
    ).toBeUndefined();
  });

  test("splits off the findings that an earlier run confirmed as resolved", async () => {
    const { open, reads } = await openWithSaved(
      [{ finding: 1, commit: LATER }],
      [LATER],
    );

    expect(open).toEqual({
      findings: [{ number: 2, finding: FINDING }],
      resolved: [{ finding: 1, commit: LATER }],
      since: HEAD,
      reviewedHead: HEAD,
    });
    expect(reads).toEqual([[HEAD, LATER]]);
  });

  test("returns no open finding when every one was resolved later", async () => {
    const { open } = await openWithSaved(
      [
        { finding: 1, commit: LATER },
        { finding: 2, commit: LATER },
      ],
      [LATER],
    );

    expect(open?.findings).toEqual([]);
  });

  test("opens a finding again when its commit is no longer in the pull request", async () => {
    const { open } = await openWithSaved(
      [{ finding: 1, commit: LATER }],
      ["2".repeat(40)],
    );

    expect([
      open?.findings.map(({ number }) => number),
      open?.resolved,
    ]).toEqual([[1, 2], []]);
  });

  test("does not read the commits when nothing was confirmed before", async () => {
    const { open, reads } = await openWithSaved([], new Error("must not read"));

    expect([open?.findings.length, reads]).toEqual([2, []]);
  });

  test("carries nothing over, logs and keeps the rows when the commits cannot be read", async () => {
    const saved = [{ finding: 1, commit: LATER }];
    const { open, logged, prePrReviews } = await openWithSaved(
      saved,
      new Error("git failed"),
    );

    expect([open?.findings.length, open?.resolved]).toEqual([2, []]);
    expect(logged).toHaveLength(1);
    expect(prePrReviews.listLaterResolutions("run-1", HEAD)).toEqual(saved);
  });
});
