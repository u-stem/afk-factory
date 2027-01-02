import { describe, expect, test } from "bun:test";

import { cli, detail, json, run, summary } from "@/cli/fakes.test-support";
import type { Run } from "@/shared/api-types";

const REVIEW = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "acme/blog#31 のレビュー",
  kind: "review",
  status: "reported",
});

const REPORT: NonNullable<Run["reviewReport"]> = {
  outcome: "reviewed",
  stopReason: null,
  summary: "検索の実装を読みました。",
  findings: [
    {
      path: "src/search.ts",
      line: 12,
      label: "imo",
      depth: null,
      aspect: null,
      title: "空の語で全件を返す",
      body: "空の語を断っていません。\n\n直してください。",
      checked: [],
    },
    {
      path: "docs/search.md",
      line: null,
      label: "nits",
      depth: null,
      aspect: null,
      title: "",
      body: "",
      checked: [],
    },
  ],
  unverified: ["テストは流していません"],
  checked: ["**リンク**: 足したリンクの先がある"],
  ciFailed: false,
  aspects: null,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const PULL_REQUEST = {
  repository: "acme/blog",
  number: 31,
  url: "https://github.com/acme/blog/pull/31",
};

const POSTED: NonNullable<Run["reviewPost"]> = {
  enabled: true,
  trigger: "label",
  followsHeadSha: null,
  rereviewsLeft: 3,
  rereviewLimit: 3,
  lineComments: 2,
  requested: false,
  requestedEntry: null,
  requestable: false,
  reviewOn: true,
  threadResolves: [],
  readsCheck: "confined",
  readCount: 4,
  unreadFiles: null,
  post: {
    state: "posted",
    reason: null,
    attempts: 1,
    final: false,
    unwatched: false,
    url: "https://github.com/acme/blog/pull/31#pullrequestreview-9",
    draft: false,
    status: null,
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
};

// 人が捨てた下書き。やり直すまで、書き直されない。
const DISCARDED: NonNullable<NonNullable<Run["reviewPost"]>["post"]> = {
  state: "discarded",
  reason: null,
  attempts: 1,
  final: false,
  unwatched: false,
  url: null,
  draft: true,
  status: null,
  updatedAt: "2026-12-10T00:00:00.000Z",
};

function routesOf(
  detailOverrides: Parameters<typeof detail>[0],
  runOverrides: Parameters<typeof run>[0],
) {
  return {
    "GET /api/work-items": json({
      items: [REVIEW],
      doneCount: 0,
      doneCountByProduct: {},
    }),
    [`GET /api/work-items/${REVIEW.id}`]: json(
      detail({
        id: REVIEW.id,
        number: 16,
        title: REVIEW.title,
        kind: "review",
        status: "reported",
        source: "github_pull_request",
        pullRequest: PULL_REQUEST,
        ...detailOverrides,
      }),
    ),
    [`GET /api/work-items/${REVIEW.id}/runs`]: json({
      items: [run({ phase: "reporting", ...runOverrides })],
    }),
    "GET /api/products": json({ items: [] }),
    "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
  };
}

const LABELS = [
  "レビュー結果",
  "  概要",
  "  指摘",
  "  確認していないこと",
  "  確認したこと",
];

describe("afktory show of a review", () => {
  test("prints the sections of the review in order, each with its label", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(
      result.stdout.split("\n").filter((line) => LABELS.includes(line)),
    ).toEqual(LABELS);
  });

  test("tells the mode and the reviewed commit", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "  コードは動かしていません。この PR は読むだけにしています。\n  レビューしたコミット: 0123456\n\n",
    );
  });

  test("prints a finding with its label, its place, its title and its body", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "  1. IMO · src/search.ts:12\n     空の語で全件を返す\n  │ 空の語を断っていません。\n  │\n  │ 直してください。\n",
    );
  });

  test("prints what was checked for a finding in a quotation", async () => {
    const findings = REPORT.findings.map((finding) => ({
      ...finding,
      checked: ["空の語で再現した"],
    }));
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: { ...REPORT, findings } }),
    );

    expect(result.stdout).toContain(
      "     確認したこと(引用)\n  │ - 空の語で再現した\n",
    );
  });

  test("prints the state of a finding after its place", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          findingFixes: [{ index: 0, status: "fixed" }],
        },
      ),
    );

    expect(result.stdout).toContain("  1. IMO · src/search.ts:12 · 修正済み\n");
  });

  test("prints the reason for declining a finding in a quotation", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          findingFixes: [
            { index: 0, status: "declined", reply: "すでに直っています。" },
          ],
        },
      ),
    );

    expect(result.stdout).toContain(
      "     見送りの理由(引用)\n  │ すでに直っています。\n",
    );
  });

  test("prints the answer to a finding in a quotation under its own caption", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          findingFixes: [
            { index: 0, status: "answered", reply: "わざとそうしています。" },
          ],
        },
      ),
    );

    expect(result.stdout).toContain(
      "     回答(引用)\n  │ わざとそうしています。\n",
    );
  });

  test("prints the state of an answered finding after its place", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          findingFixes: [
            { index: 0, status: "answered", reply: "わざとそうしています。" },
          ],
        },
      ),
    );

    expect(result.stdout).toContain(" · 回答済み\n");
  });

  test("prints a finding of the whole file by its path only", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain("  2. NITS · docs/search.md\n");
  });

  test("prints a finding for the whole pull request by its label", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: {
            ...REPORT,
            findings: [
              {
                path: null,
                line: null,
                label: "imo",
                depth: null,
                aspect: null,
                title: "PR を分ける",
                body: "",
                checked: [],
              },
            ],
          },
        },
      ),
    );

    expect(result.stdout).toContain("  1. IMO · PR 全体\n     PR を分ける\n");
  });

  test("prints how far a must was checked after its label", async () => {
    const [first] = REPORT.findings;
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: {
            ...REPORT,
            findings:
              first === undefined
                ? []
                : [{ ...first, label: "must", depth: "guessed", aspect: null }],
          },
        },
      ),
    );

    expect(result.stdout).toContain("  1. MUST · 推測 · src/search.ts:12\n");
  });

  test("tells that there is no finding", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: { ...REPORT, findings: [] } }),
    );

    expect(result.stdout).toContain("  指摘\n  指摘はありません。\n");
  });

  test("leaves out the findings of an unstructured review", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: {
            ...REPORT,
            unstructured: true,
            findings: [],
            unverified: [],
          },
        },
      ),
    );

    expect(result.stdout).not.toContain("  指摘\n");
  });

  test("does not repeat the pull request, which the attributes already name", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).not.toContain("  PR: ");
  });

  test("tells that a part of the review was left out", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: { ...REPORT, truncated: true } }),
    );

    expect(result.stdout).toContain("  長いため一部を省いています。\n");
  });

  test("tells that the review was sent to GitHub", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT, reviewPost: POSTED }),
    );

    expect(result.stdout).toContain("  投稿: GitHub に投稿しました。\n");
  });

  test("says nothing of a re-review for the first review", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT, reviewPost: POSTED }),
    );

    expect(result.stdout).not.toContain("再レビュー");
  });

  test("tells how a re-review by a reply started, which review it follows and how many are left", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: {
            ...POSTED,
            trigger: "reply",
            followsHeadSha: "fedcba9876543210fedcba9876543210fedcba98",
            rereviewsLeft: 0,
          },
        },
      ),
    );

    expect(result.stdout).toContain(
      "  再レビュー: 指摘への返信を受けて自動でもう一度レビューしました。\n    前のレビューのコミットは fedcba9 です。\n    自動の再レビューは上限の3回に達しました。ラベルを付け直すとまた自動で始まります。\n",
    );
  });

  test("tells how many threads of the previous review were resolved", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: {
            ...POSTED,
            threadResolves: [
              { state: "resolved", reason: null, retry: true, count: 2 },
            ],
          },
        },
      ),
    );

    expect(result.stdout).toContain(
      "  スレッド: 前の指摘のスレッドを2件解決しました。\n",
    );
  });

  test("tells the threads that could not be resolved, on the lines that follow", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: {
            ...POSTED,
            threadResolves: [
              { state: "resolved", reason: null, retry: true, count: 1 },
              { state: "failed", reason: "rejected", retry: false, count: 1 },
            ],
          },
        },
      ),
    );

    expect(result.stdout).toContain(
      "  スレッド: 前の指摘のスレッドを1件解決しました。\n    前の指摘のスレッド1件は GitHub が解決を受け付けませんでした。再試行は終わりました。\n",
    );
  });

  test("says nothing of threads when no thread was resolved", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT, reviewPost: POSTED }),
    );

    expect(result.stdout).not.toContain("スレッド");
  });

  test("prints the link of the review that was written", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT, reviewPost: POSTED }),
    );

    expect(result.stdout).toContain(
      "    https://github.com/acme/blog/pull/31#pullrequestreview-9\n",
    );
  });

  test("tells that nothing was written while the posting is off", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: { ...POSTED, enabled: false, post: null },
        },
      ),
    );

    expect(result.stdout).toContain(
      "  投稿: GitHub には投稿していません。「レビューの投稿」が無効です。\n",
    );
  });

  test("tells to press the retry button of a review that waits for a check", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: {
            ...POSTED,
            post: DISCARDED,
          },
        },
      ),
    );

    expect(result.stdout).toContain(
      "    「やり直す」でもう一度レビューできます。\n",
    );
  });

  test("does not tell to press the retry button of a review that is done", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        { status: "done" },
        {
          reviewReport: REPORT,
          reviewPost: {
            ...POSTED,
            post: DISCARDED,
          },
        },
      ),
    );

    expect(result.stdout).not.toContain("「やり直す」");
  });

  test("tells the places that were read", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT, reviewPost: POSTED }),
    );

    expect(result.stdout).toContain(
      "  読んだ場所: 作業のフォルダの中だけです。読み出しは4回でした。\n",
    );
  });

  test("indents the lines after the first line of the posting", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: {
            ...POSTED,
            post: {
              state: "posted",
              reason: null,
              attempts: 1,
              final: false,
              unwatched: false,
              url: null,
              draft: false,
              status: "success",
              updatedAt: "2026-12-10T00:00:00.000Z",
            },
          },
        },
      ),
    );

    expect(result.stdout).toContain("    コミットステータスを付けました。\n");
  });

  test("prints no line of the places that were read for a run that is not checked", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: { ...POSTED, readsCheck: null },
        },
      ),
    );

    expect(result.stdout).not.toContain("読んだ場所:");
  });

  test("prints no posting line for a run without a posting record", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).not.toContain("投稿:");
  });

  test("tells that the review could not be read, not that there is none", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: null, reviewReportUnreadable: true }),
    );

    expect(result.stdout).toContain("  レビュー結果を読み込めませんでした。\n");
  });

  test("prints no result section for a run that has no review", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: null, reviewReportUnreadable: false }),
    );

    expect(result.stdout).not.toContain("レビュー結果");
  });

  test("tells how to finish the item when the result can be confirmed", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({ confirmRunId: "run-1" }, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain("読んだら: afktory confirm 16 --run 1");
  });

  test("tells how to post the review when a human can ask for it", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        {
          reviewReport: REPORT,
          reviewPost: { ...POSTED, post: null, requestable: true },
        },
      ),
    );

    expect(result.stdout).toContain(
      "GitHub に投稿するには: afktory post-review 16 --run 1",
    );
  });

  test("does not tell how to post the review when a human cannot ask for it", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT, reviewPost: POSTED }),
    );

    expect(result.stdout).not.toContain("afktory post-review");
  });

  test("names the origin by the pull request", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "GitHub の PR acme/blog#31 https://github.com/acme/blog/pull/31",
    );
  });

  test("strips the control characters that the agent wrote", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf(
        {},
        { reviewReport: { ...REPORT, summary: "ok\u001b[31mred\u001b[0m" } },
      ),
    );

    expect(result.stdout).not.toContain("\u001b");
  });
});

describe("afktory show of a review whose result is withheld", () => {
  const routes = () =>
    routesOf({ confirmRunId: "run-1" }, { reviewReport: REPORT });

  test("does not print the result when the output is not a terminal", async () => {
    const result = await cli(["show", "16"], routes());

    expect(result.stdout).not.toContain("検索の実装を読みました。");
  });

  test("tells in one line to read the result on a terminal", async () => {
    const result = await cli(["show", "16"], routes());

    expect(result.stdout).toContain(
      "  結果は端末でないため表示していません。端末で afktory show 16 を開いて読んでください\n",
    );
  });

  test("tells the state of the posting although the result is withheld", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        { confirmRunId: "run-1" },
        { reviewReport: REPORT, reviewPost: POSTED },
      ),
    );

    expect(result.stdout).toContain("  投稿: GitHub に投稿しました。\n");
  });

  test("does not print the command that would print the result", async () => {
    const result = await cli(["show", "16"], routes());

    expect(result.stdout).not.toContain("--result");
  });

  test("does not tell how to confirm what was not shown", async () => {
    const result = await cli(["show", "16"], routes());

    expect(result.stdout).not.toContain("読んだら: afktory confirm");
  });

  test("prints the result on a terminal", async () => {
    const result = await cli(["show", "16"], routes(), { outIsTty: true });

    expect(result.stdout).toContain("検索の実装を読みました。");
  });

  test("prints the result when it is asked for", async () => {
    const result = await cli(["show", "16", "--result"], routes());

    expect(result.stdout).toContain("検索の実装を読みました。");
  });

  test("leaves the result out of the JSON when the output is not a terminal", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(JSON.parse(result.stdout)).toMatchObject({
      runs: [{ reviewReport: null }],
      reviewResultWithheld: true,
    });
  });

  test("keeps the result in the JSON when it is asked for", async () => {
    const result = await cli(["show", "16", "--json", "--result"], routes());

    expect(JSON.parse(result.stdout).runs[0].reviewReport.summary).toBe(
      "検索の実装を読みました。",
    );
  });

  test("does not mark the JSON of an item that has no result", async () => {
    const result = await cli(
      ["show", "16", "--json"],
      routesOf({}, { reviewReport: null }),
    );

    expect(JSON.parse(result.stdout).reviewResultWithheld).toBeUndefined();
  });
});

describe("afktory show --json of a run with a review before its pull request", () => {
  const PRE: Run["prePrReviews"][number] = {
    headSha: "a".repeat(40),
    outcome: "reviewed",
    reason: null,
    report: { ...REPORT, summary: "SECRET summary" },
    costUsd: 0.5,
    activeMs: 1000,
    forcedReason: null,
    createdAt: "2026-12-04T09:10:00.000Z",
    fix: null,
  };
  const routes = () => routesOf({}, { prePrReviews: [PRE] });

  test("leaves the report out of the JSON when the output is not a terminal", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(result.stdout).not.toContain("SECRET");
  });

  test("keeps the outcome and the cost in the JSON when the output is not a terminal", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(JSON.parse(result.stdout).runs[0].prePrReviews).toEqual([
      { ...PRE, report: null },
    ]);
  });

  test("tells that the result is withheld", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(JSON.parse(result.stdout).reviewResultWithheld).toBe(true);
  });

  test("does not mark the JSON when the review has no report to withhold", async () => {
    const result = await cli(
      ["show", "16", "--json"],
      routesOf(
        {},
        {
          prePrReviews: [
            { ...PRE, outcome: "skipped", reason: "empty_diff", report: null },
          ],
        },
      ),
    );

    expect(JSON.parse(result.stdout).reviewResultWithheld).toBeUndefined();
  });

  test("keeps the report in the JSON when it is asked for", async () => {
    const result = await cli(["show", "16", "--json", "--result"], routes());

    expect(
      JSON.parse(result.stdout).runs[0].prePrReviews[0].report.summary,
    ).toBe("SECRET summary");
  });

  test("keeps the report in the JSON on a terminal", async () => {
    const result = await cli(["show", "16", "--json"], routes(), {
      outIsTty: true,
    });

    expect(
      JSON.parse(result.stdout).runs[0].prePrReviews[0].report.summary,
    ).toBe("SECRET summary");
  });

  test("does not print the text of the report in the text output", async () => {
    const result = await cli(["show", "16", "--result"], routes());

    expect(result.stdout).not.toContain("SECRET");
  });
});

describe("afktory show of a review that did not run the code", () => {
  const STOPPED: NonNullable<Run["reviewReport"]> = {
    ...REPORT,
    mode: "executing",
    outcome: "stopped",
    stopReason: "ビルドの手順が不審です",
  };

  test("quotes the reason apart from the line of the mode", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: STOPPED }),
    );

    expect(result.stdout).toContain(
      "  コードは動かしていません。\n  理由(引用)\n  │ ビルドの手順が不審です\n",
    );
  });

  test("names the reason of a run that was stopped midway as such", async () => {
    const result = await cli(
      ["show", "16", "--result"],
      routesOf({}, { reviewReport: { ...STOPPED, executed: true } }),
    );

    expect(result.stdout).toContain("  止めた理由(引用)\n");
  });
});
