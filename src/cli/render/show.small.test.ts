import { describe, expect, test } from "bun:test";

import type { Product, Run, WorkItemDetail } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import {
  DESIGN_SAMPLE,
  detail,
  INPUT_FACTS,
  inputRequest,
  leftoverIssue,
  NOW,
  product,
  REQUEST_ANSWERS,
  REQUIREMENTS_SAMPLE,
  run,
  TIME_ZONE,
} from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import { renderDetail } from "@/cli/render/show";
import { bandFactsOf } from "@/client/features/work-items/lib/detail-band";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import type {
  ChangeRequestStop,
  IssueLeftover,
  ReplyPost,
} from "@/shared/api-types";
import { REFUTATION_SAMPLE } from "@/shared/design-refutation.test-support";
import type { FlowPattern } from "@/shared/flow-pattern";
import {
  RUN_LIMIT_PLACE_TEXT,
  STAGE_LIMIT_PLACE_TEXT,
} from "@/shared/limit-place-text";
import {
  incompleteReportText,
  NO_REREVIEW_AFTER_FIX_TEXT,
} from "@/shared/next-step-text";
import { postMergeBandText } from "@/shared/post-merge-text";
import { stallBandTextOf } from "@/shared/run-labels";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

// サーバーの値は、洗ってから渡す(`toSafe`)。
function show(
  item: WorkItemDetail,
  runs: readonly Run[],
  products: readonly Product[],
  env: RenderEnv,
) {
  return renderDetail(
    toSafe(item),
    toSafe(runs),
    toSafe(products),
    env,
    `http://127.0.0.1:23500/items/${item.id}`,
    true,
  );
}

// 説明の節の行。見出しの次から、実行の節の前の空行の手前まで。
function descriptionOf(lines: readonly string[]): string[] {
  return lines.slice(lines.indexOf("説明") + 1, lines.indexOf("実行") - 1);
}

const STORE = product({
  id: "p-store",
  name: "ストア",
  repositories: ["acme/store-web", "acme/store-api"],
});

describe("renderDetail", () => {
  test("shows the title, the attributes, the description and the runs", () => {
    const item = detail({
      number: 16,
      kind: "bug",
      title: "ログインのエラーを直す",
      description: "## 背景\n\n文言が分かりにくい。",
      status: "in_review",
      productId: "p-store",
      repository: "acme/store-web",
      source: "cli",
    });
    const runs = [
      run({
        attempt: 2,
        result: "succeeded",
        phase: "publishing",
        prNumber: 12,
        prUrl: "https://github.com/acme/store-web/pull/12",
      }),
      run({
        id: "run-1",
        attempt: 1,
        result: "failed",
        phase: "verifying",
        failureKind: "checks_failed",
        startedAt: "2026-12-03T00:10:00.000Z",
        finishedAt: "2026-12-03T00:15:00.000Z",
        activeMs: 2 * 60_000,
        costUsd: 0.5,
      }),
    ];

    expect(show(item, runs, [STORE], PLAIN)).toEqual([
      "AFK-16  ログインのエラーを直す",
      "",
      "  種別        不具合",
      "  状態        確認待ち",
      "  PR          #12 https://github.com/acme/store-web/pull/12",
      "  プロダクト  ストア",
      "  リポジトリ  acme/store-web",
      "  追加元      CLI",
      "  登録日時    12月4日 9:05",
      "  更新日時    12月4日 9:35",
      "  画面        http://127.0.0.1:23500/items/0192ce07-0000-7000-8000-000000000001",
      "",
      "説明",
      "  │ ## 背景",
      "  │",
      "  │ 文言が分かりにくい。",
      "",
      "実行 2 · 合計 $1.73",
      "  2回目  成功  PR · 12月4日 9:10 · 30分 · $1.23 · PR #12",
      "  1回目  失敗  検証 · 12月3日 9:10 · 5分 · $0.50",
      "               検証が通りませんでした",
    ]);
  });

  test.each([
    ["confined", " · 囲いの中で実行"],
    ["sandbox", " · VM の中で実行"],
    ["mac", ""],
    [null, ""],
  ] as const)(
    "tells where a run worked after its cost: %s",
    (placeKind, text) => {
      const lines = show(
        detail(),
        [run({ placeKind, prNumber: 12 })],
        [],
        PLAIN,
      );

      expect(lines.filter((line) => line.includes("回目"))).toEqual([
        `  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23${text} · PR #12`,
      ]);
    },
  );

  test("names the version of Claude Code that the launches of a run used", () => {
    const runs = [
      run({
        prNumber: 12,
        claudeCodeVersions: ["2.1.348"],
      }),
    ];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23 · PR #12 · Claude Code 2.1.348",
    ]);
  });

  test("names every version when the launches of a run used more than one", () => {
    const runs = [run({ claudeCodeVersions: ["2.1.348", "2.1.349"] })];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23 · Claude Code 2.1.348、2.1.349",
    ]);
  });

  test("names the models that ran, after the version of Claude Code", () => {
    const runs = [
      run({
        claudeCodeVersions: ["2.1.348"],
        models: ["claude-sonnet-5-5", "claude-haiku-5-5"],
      }),
    ];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23 · Claude Code 2.1.348 · モデル claude-sonnet-5-5、claude-haiku-5-5",
    ]);
  });

  test("marks the models of a run that ran on another model than asked", () => {
    const runs = [run({ models: ["claude-sonnet-5-5"], modelMismatch: true })];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23 · モデル claude-sonnet-5-5（指定と違うモデル）",
    ]);
  });

  test("names the effort that was used, after the models", () => {
    const runs = [
      run({
        claudeCodeVersions: ["2.1.348"],
        models: ["claude-opus-5-6"],
        efforts: [{ requested: null, actual: "medium", pending: false }],
      }),
    ];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23 · Claude Code 2.1.348 · モデル claude-opus-5-6 · effort medium（指定なし）",
    ]);
  });

  test("breaks the cost of a run down by step, under its row", () => {
    const runs = [
      run({
        costBreakdown: {
          steps: [
            {
              label: "implementing",
              costUsd: 0.9,
              parts: [
                { model: "claude-opus-5-6", effort: "medium", costUsd: 0.8 },
                { model: "claude-haiku-5-5", effort: null, costUsd: 0.1 },
              ],
            },
            {
              label: "pre_reviewing",
              costUsd: 0.13,
              parts: [
                { model: "claude-opus-5-6", effort: "medium", costUsd: 0.13 },
              ],
            },
            { label: "claim_checking", costUsd: null, parts: [] },
          ],
          unrecordedUsd: 0.2,
        },
      }),
    ];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.slice(lines.indexOf("実行 1"))).toEqual([
      "実行 1",
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23",
      "    費用の内訳",
      "      実装                                                    $0.90",
      "                       claude-opus-5-6 · effort medium        $0.80",
      "                       claude-haiku-5-5 · effort 記録なし     $0.10",
      "      PR 前のレビュー  claude-opus-5-6 · effort medium        $0.13",
      "      本文の確認                                           記録なし",
      "      内訳の記録なし                                          $0.20",
    ]);
  });

  test("shows the row of a run from an older server that has no breakdown of the cost", () => {
    const old = run();
    Reflect.deleteProperty(old, "costBreakdown");

    const lines = show(detail(), [old], [], PLAIN);

    expect(lines.slice(lines.indexOf("実行 1"))).toEqual([
      "実行 1",
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23",
    ]);
  });

  test("marks nothing when the run has a mismatch but no model is known", () => {
    const runs = [run({ models: [], modelMismatch: true })];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23",
    ]);
  });

  test("shows a succeeded run that made no commits as ending at the implementing phase", () => {
    const runs = [run({ result: "succeeded", phase: "implementing" })];

    const lines = show(detail(), runs, [], PLAIN);

    expect(lines.filter((line) => line.includes("回目"))).toEqual([
      "  1回目  成功  実装 · 12月4日 9:10 · 30分 · $1.23",
    ]);
  });

  test("names what the review waits for instead of its findings", () => {
    const lines = show(
      detail({
        status: "in_review",
        review: {
          id: "0192ce07-0000-7000-8000-000000000021",
          number: 21,
          status: "reported",
          findingCount: 5,
          rereviewPending: false,
          findingFixWait: "fix_running",
        },
      }),
      [],
      [],
      PLAIN,
    );

    expect(lines).toContain("  レビュー  AFK-21 指摘を修正中");
  });

  test("names the review of the pull request that an item made, with its number and state", () => {
    const lines = show(
      detail({
        status: "in_review",
        review: {
          id: "0192ce07-0000-7000-8000-000000000021",
          number: 21,
          status: "reported",
          findingCount: 5,
          rereviewPending: false,
          findingFixWait: null,
        },
      }),
      [],
      [],
      PLAIN,
    );

    expect(lines).toContain("  レビュー  AFK-21 確認待ち・指摘5件");
  });

  test("does not show a review row for an item that has no review", () => {
    const lines = show(detail({ review: null }), [], [], PLAIN);

    expect(lines.some((line) => line.includes("レビュー "))).toBe(false);
  });

  test("names the audit of the pull request that an item made, with its number and state", () => {
    const lines = show(
      detail({
        status: "done",
        audit: {
          id: "0192ce07-0000-7000-8000-000000000031",
          number: 31,
          status: "reported",
        },
      }),
      [],
      [],
      PLAIN,
    );

    expect(lines).toContain("  監査      AFK-31 確認待ち");
  });

  test("does not show an audit row for an item that has no audit", () => {
    const lines = show(detail({ audit: null }), [], [], PLAIN);

    expect(lines.some((line) => line.includes("監査 "))).toBe(false);
  });

  test("tells how to ask for an audit when the server allows it", () => {
    const lines = show(
      detail({ number: 16, status: "done", auditRequestable: true }),
      [],
      [],
      PLAIN,
    );

    expect(
      lines.some((line) =>
        line.endsWith("監査するなら: afktory request-audit 16"),
      ),
    ).toBe(true);
  });

  test("does not tell how to ask for an audit when the server does not allow it", () => {
    const lines = show(
      detail({ number: 16, status: "done", auditRequestable: false }),
      [],
      [],
      PLAIN,
    );

    expect(lines.some((line) => line.includes("request-audit"))).toBe(false);
  });

  test.each([
    ["tells how", true, 1],
    ["does not tell how", false, 0],
  ] as const)(
    "%s to ask for the skipped re-review, as the server decided",
    (_case, rereviewRequestable, count) => {
      const lines = show(
        detail({ number: 16, status: "done", rereviewRequestable }),
        [],
        [],
        PLAIN,
      );

      expect(
        lines.filter((line) =>
          line.endsWith(
            "もう一度レビューするなら: afktory request-rereview 16",
          ),
        ),
      ).toHaveLength(count);
    },
  );

  test("names the item that made the pull request that a review item reviews", () => {
    const lines = show(
      detail({
        kind: "review",
        originItem: {
          id: "0192ce07-0000-7000-8000-000000000018",
          number: 18,
          title: "元の題",
        },
      }),
      [],
      [],
      PLAIN,
    );

    expect(lines).toContain("  元のタスク  AFK-18");
  });

  describe("the pattern of the item", () => {
    test("shows the pattern that differs from the default of the kind", () => {
      const lines = show(
        detail({ kind: "feature", pattern: "design_first" }),
        [],
        [],
        PLAIN,
      );

      expect(lines).toContain("  実装の前に  設計");
    });

    test.each<[FlowPattern, string]>([
      ["requirements_first", "要件"],
      ["requirements_design_first", "要件、設計"],
    ])("names the documents that %s writes", (pattern, text) => {
      const lines = show(detail({ kind: "feature", pattern }), [], [], PLAIN);

      expect(lines).toContain(`  実装の前に  ${text}`);
    });

    test("shows no pattern for an item that has none", () => {
      const lines = show(detail({ kind: "feature" }), [], [], PLAIN);

      expect(lines.some((line) => line.includes("実装の前に"))).toBe(false);
    });

    test("shows no pattern that is the default of the kind", () => {
      const lines = show(
        detail({ kind: "feature", pattern: "implementation" }),
        [],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("実装の前に"))).toBe(false);
    });
  });

  describe("the lines of the requirements of runs", () => {
    const REQUIREMENTS: NonNullable<Run["requirements"]> = {
      summary: "Readers can search the posts by title",
      acceptanceCriteria: [
        "Typing in the box narrows the list to matching titles",
        "Clearing the box shows every post again",
      ],
      constraints: ["Keep the list under one second"],
      outOfScope: ["Searching the body of a post"],
      openQuestions: ["Should the search ignore case?"],
      digest: "f".repeat(64),
      costUsd: 0.5,
      activeMs: 4000,
      createdAt: "2026-12-04T00:20:00.000Z",
      approvedAt: null,
      approvedEntry: null,
      redoable: false,
    };

    const requirementsOf = (
      requirements: Run["requirements"],
      showReview = true,
      overrides: Parameters<typeof run>[0] = {},
    ) =>
      renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([run({ requirements, ...overrides })]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        showReview,
      );

    test("prints the requirements after the table of the runs", () => {
      const lines = requirementsOf(REQUIREMENTS);

      expect(lines.slice(lines.indexOf("要件"))).toEqual([
        "要件",
        "  1回目 · $0.50",
        "  │ Readers can search the posts by title",
        "",
        "  やらないこと",
        "    - Searching the body of a post",
        "",
        "  決まっていない点",
        "    - Should the search ignore case?",
        "",
        "  受け入れ条件",
        "    1. Typing in the box narrows the list to matching titles",
        "    2. Clearing the box shows every post again",
        "",
        "  守る条件",
        "    1. Keep the list under one second",
      ]);
    });

    test("lines up the numbers of ten or more criteria", () => {
      const lines = requirementsOf({
        ...REQUIREMENTS,
        acceptanceCriteria: Array.from({ length: 10 }, () => "Same"),
      });

      expect([
        lines.includes("     1. Same"),
        lines.includes("    10. Same"),
      ]).toEqual([true, true]);
    });

    test("prints the requirements of an old server that does not know the conditions to keep", () => {
      const old = { ...REQUIREMENTS };
      Reflect.deleteProperty(old, "constraints");

      const lines = requirementsOf(old);

      expect([
        lines.includes("  守る条件"),
        lines.includes("  やらないこと"),
      ]).toEqual([false, true]);
    });

    test.each([
      ["screen", "  1回目 · $0.50 · 12月4日 9:20 に承認"],
      ["mcp", "  1回目 · $0.50 · 12月4日 9:20 に MCP から承認"],
    ] as const)(
      "says when and from where the requirements were approved (%s)",
      (approvedEntry, head) => {
        const lines = requirementsOf({
          ...REQUIREMENTS,
          approvedAt: "2026-12-04T00:20:00.000Z",
          approvedEntry,
        });

        expect(lines[lines.indexOf("要件") + 1]).toBe(head);
      },
    );

    test("gives no section for runs without requirements", () => {
      expect(requirementsOf(null)).not.toContain("要件");
    });

    test("does not print the text of the requirements outside a terminal", () => {
      const lines = requirementsOf(REQUIREMENTS, false);

      expect(lines.slice(lines.indexOf("要件"))).toEqual([
        "要件",
        "  1回目 · $0.50",
        "  要件は端末でないため表示していません。端末で afktory show 12 を開いて読んでください",
      ]);
    });

    test("prints the note of a redo before the requirements, outside a terminal too", () => {
      const lines = requirementsOf(REQUIREMENTS, false, {
        requirementsRedo: { note: "Include the empty state.", entry: "screen" },
      });

      expect(lines.slice(lines.indexOf("要件"))).toEqual([
        "要件",
        "  1回目 · $0.50",
        "  直してほしい点",
        "  │ Include the empty state.",
        "",
        "  要件は端末でないため表示していません。端末で afktory show 12 を開いて読んでください",
      ]);
    });

    test("says that a note of a redo came over MCP", () => {
      const lines = requirementsOf(null, true, {
        requirementsRedo: { note: "Include the empty state.", entry: "mcp" },
      });

      expect(lines).toContain("  直してほしい点（MCP から）");
    });

    test("prints the note of a redo whose requirements are not written yet", () => {
      const lines = requirementsOf(null, true, {
        requirementsRedo: { note: "Include the empty state.", entry: "screen" },
      });

      expect(lines.slice(lines.indexOf("要件"))).toEqual([
        "要件",
        "  1回目",
        "  直してほしい点",
        "  │ Include the empty state.",
      ]);
    });

    test("prints the requirements before the design", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({
            requirements: REQUIREMENTS,
            design: {
              summary: "S",
              approach: "A",
              files: [],
              openQuestions: [],
              overview: null,
              answers: [],
              mockup: null,
              mockupVersion: 0,
              mockupRedoable: false,
              details: null,
              decision: null,
              digest: "d".repeat(64),
              costUsd: 0.1,
              activeMs: 1,
              createdAt: "2026-12-04T00:20:00.000Z",
              approvedAt: null,
              approvedEntry: null,
              redoable: false,
              split: null,
              refutation: null,
            },
          }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        true,
      );

      expect(lines.indexOf("要件")).toBeLessThan(lines.indexOf("設計"));
    });
  });

  describe("the lines of the design of runs", () => {
    const DESIGN: NonNullable<Run["design"]> = {
      summary: "Add a search box",
      approach: "Filter the posts by title.\n\nKeep the list sorted.",
      files: ["src/list.ts", "src/list.test.ts"],
      openQuestions: ["Should the search ignore case?"],
      overview: null,
      answers: [],
      mockup: null,
      mockupVersion: 0,
      mockupRedoable: false,
      details: null,
      decision: null,
      digest: "d".repeat(64),
      costUsd: 0.5,
      activeMs: 4000,
      createdAt: "2026-12-04T00:20:00.000Z",
      approvedAt: null,
      approvedEntry: null,
      redoable: false,
      split: null,
      refutation: null,
    };

    const designOf = (design: Run["design"], showReview = true) =>
      renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([run({ design })]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        showReview,
      );

    test("prints the design after the table of the runs, in the order of the screen", () => {
      const lines = designOf(DESIGN);

      expect(lines.slice(lines.indexOf("設計"))).toEqual([
        "設計",
        "  1回目 · $0.50",
        "  │ Add a search box",
        "",
        "  方針",
        "  │ Filter the posts by title.",
        "  │",
        "  │ Keep the list sorted.",
        "",
        "  変える見込みのファイル",
        "    - src/list.ts",
        "    - src/list.test.ts",
        "",
        "  決まっていない点",
        "    - Should the search ignore case?",
        "",
        "  反証: 記録なし",
      ]);
    });

    test("prints the mockup in one line before the files, with the reason why there is none", () => {
      const lines = designOf({
        ...DESIGN,
        mockup: { outcome: "not_needed", reason: "Only the wording changes." },
        mockupVersion: 0,
        mockupRedoable: false,
      });

      expect(
        lines.slice(
          lines.indexOf("  │ Keep the list sorted."),
          lines.indexOf("  変える見込みのファイル"),
        ),
      ).toEqual([
        "  │ Keep the list sorted.",
        "",
        "  画面のモックアップ: Only the wording changes.",
        "",
      ]);
    });

    test("prints what the mockup assumes under its line", () => {
      const lines = designOf({
        ...DESIGN,
        mockup: {
          outcome: "drawn",
          reason: null,
          assumptions: ["The box is on the left."],
        },
      });

      expect(
        lines.slice(
          lines.indexOf("  画面のモックアップ: 画面で見られます"),
          lines.indexOf("  変える見込みのファイル"),
        ),
      ).toEqual([
        "  画面のモックアップ: 画面で見られます",
        "",
        "  仮に決めたこと",
        "    - The box is on the left.",
        "",
      ]);
    });

    test("prints the mockup of an old server that does not know what it assumes", () => {
      const old = {
        outcome: "drawn",
        reason: null,
        assumptions: ["MARK-assumption"],
      } as const;
      const mockup = { ...old };
      Reflect.deleteProperty(mockup, "assumptions");

      expect(designOf({ ...DESIGN, mockup })).toContain(
        "  画面のモックアップ: 画面で見られます",
      );
    });

    test.each([
      [
        "why there is none",
        { outcome: "not_needed", reason: "Only the wording changes." },
      ],
      [
        "what it assumes",
        {
          outcome: "drawn",
          reason: null,
          assumptions: ["Only the wording changes."],
        },
      ],
    ] as const)(
      "prints no text of the agent about the mockup outside a terminal: %s",
      (_name, mockup) => {
        const lines = designOf({ ...DESIGN, mockup }, false);

        expect(lines.join("\n")).not.toContain("Only the wording changes.");
      },
    );

    describe("the revisions of the mockup", () => {
      const REVISION = {
        number: 1,
        note: "Move the box.",
        entry: null,
        places: [{ number: 4, label: "MARK-place", heading: null }],
        result: { outcome: "declined", reason: "MARK-declined" },
        costUsd: 0.82,
        activeMs: 108_000,
        requestedAt: "2026-12-04T00:45:00.000Z",
        finishedAt: "2026-12-04T00:50:00.000Z",
      } as const;
      const linesOf = (
        showReview: boolean,
        result: Run["result"] = "paused",
        entry: "mcp" | null = null,
      ) =>
        renderDetail(
          toSafe(detail({ kind: "feature", number: 12 })),
          toSafe([
            run({
              result,
              design: {
                ...DESIGN,
                mockup: { outcome: "drawn", reason: null, assumptions: [] },
              },
              mockupRevisions: [
                { ...REVISION, entry, places: [...REVISION.places] },
                {
                  ...REVISION,
                  number: 2,
                  places: [],
                  result: { outcome: "failed", reason: "run_budget" },
                },
                {
                  ...REVISION,
                  number: 3,
                  places: [],
                  result: null,
                  finishedAt: null,
                },
              ],
            }),
          ]),
          toSafe([]),
          PLAIN,
          "http://127.0.0.1:23500/items/x",
          showReview,
        );
      const from = (lines: readonly string[]) => {
        const start = lines.indexOf("  モックアップの直し");
        return lines.slice(start - 2, start + 13);
      };

      test("are printed after the mockup, from the first one", () => {
        expect(from(linesOf(true))).toEqual([
          "  画面のモックアップ: 画面で見られます",
          "",
          "  モックアップの直し",
          "  1件目 · 直しませんでした · $0.82 · 1分48秒",
          "  │ Move the box.",
          "  場所: 4「MARK-place」",
          "  理由: MARK-declined",
          "  2件目 · 直せませんでした · $0.82 · 1分48秒",
          "  │ Move the box.",
          "  理由: 1回の実行の金額の上限に達したため",
          `  ${RUN_LIMIT_PLACE_TEXT}`,
          "  3件目 · まだ終わっていません",
          "  │ Move the box.",
          "",
          expect.any(String),
        ]);
      });

      test("say that a request came over MCP", () => {
        expect(linesOf(true, "paused", "mcp")).toContain(
          "  1件目（MCP から） · 直しませんでした · $0.82 · 1分48秒",
        );
      });

      test.each<[Run["result"], string]>([
        ["running", "まだ終わっていません"],
        ["paused", "まだ終わっていません"],
        ["succeeded", "途中で終わりました · $0.82 · 1分48秒"],
        ["failed", "途中で終わりました · $0.82 · 1分48秒"],
        ["canceled", "中止しました · $0.82 · 1分48秒"],
      ])(
        "tell what an open one spent once its run ended (%s)",
        (result, text) => {
          for (const showReview of [true, false]) {
            expect(linesOf(showReview, result)).toContain(`  3件目 · ${text}`);
          }
        },
      );

      test("keep the notes of the person, and no text of the agent, outside a terminal", () => {
        const lines = from(linesOf(false));

        expect(lines).toContain("  │ Move the box.");
        expect(lines).toContain("  場所: 4");
        expect(lines).toContain("  理由: 注文が設計の文と食い違うため");
        expect(lines.join("\n")).not.toContain("MARK-");
      });
    });

    test("prints the refutation after the design, with every objection in full", () => {
      const lines = designOf({ ...DESIGN, refutation: REFUTATION_SAMPLE });

      expect(lines.slice(lines.indexOf("  反証"))).toEqual([
        "  反証",
        "  反論2件（直した1件、直さなかった1件） · $0.90",
        "",
        "  1. MARK-must-title",
        "  MUST · 方針 · 直さないと回答",
        "  │ MARK-must-body",
        "  証拠: src/MARK-list.ts:12、受け入れ条件 3",
        "  直さない理由",
        "  │ MARK-must-reason",
        "",
        "  2. MARK-nits-title",
        "  NITS · テスト · 直したと回答",
        "  │ MARK-nits-body",
        "  証拠: 守る条件 2",
        "  直した内容",
        "  │ MARK-nits-reason",
        "",
        "  受け取らなかった反論",
        "    - IMO MARK-dropped-title（証拠の場所か番号が見つからないため）",
      ]);
    });

    test("prints an objection that got no answer without a reason", () => {
      const lines = designOf({
        ...DESIGN,
        refutation: {
          ...REFUTATION_SAMPLE,
          objections: REFUTATION_SAMPLE.objections
            .slice(0, 1)
            .map((objection) => ({ ...objection, answer: null })),
          dropped: [],
          answerStop: "no_answer",
        },
      });

      expect(lines.slice(-4)).toEqual([
        "  1. MARK-must-title",
        "  MUST · 方針 · 回答なし",
        "  │ MARK-must-body",
        "  証拠: src/MARK-list.ts:12、受け入れ条件 3",
      ]);
    });

    test("prints only the counts of the refutation outside a terminal", () => {
      const text = designOf(
        { ...DESIGN, refutation: REFUTATION_SAMPLE },
        false,
      ).join("\n");

      expect([
        text.includes("  反証: 反論2件（直した1件、直さなかった1件） · $0.90"),
        text.includes("MARK-"),
      ]).toEqual([true, false]);
    });

    test("prints no cost for a refutation that was skipped", () => {
      const lines = designOf({
        ...DESIGN,
        refutation: {
          ...REFUTATION_SAMPLE,
          outcome: "skipped",
          reason: "time_short",
          objections: [],
          dropped: [],
          costUsd: 0,
        },
      });

      expect(lines.slice(-2)).toEqual([
        "  見送りました（1回の実行の残りの時間が足りなかったため）",
        `  ${RUN_LIMIT_PLACE_TEXT}`,
      ]);
    });

    test("prints the design of an old server that does not know the refutation", () => {
      const old = { ...DESIGN };
      Reflect.deleteProperty(old, "refutation");

      expect(designOf(old).at(-1)).toBe("  反証: 記録なし");
    });

    test("prints the impact and the sections after the approach, with the sections that do not apply", () => {
      const lines = designOf({
        ...DESIGN,
        overview: null,
        answers: [],
        mockup: null,
        mockupVersion: 0,
        mockupRedoable: false,
        details: {
          impact: "The drafts use the same list.",
          sections: [{ kind: "test", text: "Narrow the list by a word." }],
        },
      });

      expect(
        lines.slice(
          lines.indexOf("  影響の範囲"),
          lines.indexOf("  変える見込みのファイル"),
        ),
      ).toEqual([
        "  影響の範囲",
        "  │ The drafts use the same list.",
        "",
        "  テスト",
        "  │ Narrow the list by a word.",
        "",
        "  当てはまらない節: 画面と出力、データ、外部とのつなぎ目、処理の流れ、セキュリティ、移行と戻し方、性能と運用",
        "",
      ]);
    });

    test("prints what the approval depends on after the approach", () => {
      const lines = designOf({
        ...DESIGN,
        decision: {
          irreversible: ["The notes are deleted."],
          personSteps: [{ at: "before_merge", text: "Export the notes." }],
          notDoing: [],
          alternatives: [],
        },
      });
      const from = lines.indexOf("  取り返しがつかないこと");

      expect(lines.slice(from, from + 5)).toEqual([
        "  取り返しがつかないこと",
        "    - The notes are deleted.",
        "",
        "  承認した後に、あなたがすること",
        "    - マージの前: Export the notes.",
      ]);
    });

    test("prints the design of an old server that does not know what the approval depends on", () => {
      const old = { ...DESIGN };
      Reflect.deleteProperty(old, "decision");

      expect(designOf(old)).toEqual(designOf(DESIGN));
    });

    test("prints no line of the sections left out when every section applies", () => {
      const lines = designOf({
        ...DESIGN,
        overview: null,
        answers: [],
        mockup: null,
        mockupVersion: 0,
        mockupRedoable: false,
        details: {
          impact: "None.",
          sections: DESIGN_SECTION_KINDS.map((kind) => ({
            kind,
            text: "Text.",
          })),
        },
      });

      expect(lines.join("\n")).not.toContain("当てはまらない節");
    });

    test("prints the design of an old server that does not know the impact", () => {
      const old = { ...DESIGN };
      Reflect.deleteProperty(old, "details");

      const lines = designOf(old);

      expect([
        lines.includes("  影響の範囲"),
        lines.includes("  変える見込みのファイル"),
      ]).toEqual([false, true]);
    });

    test("leaves out the lists that are empty", () => {
      const lines = designOf({ ...DESIGN, files: [], openQuestions: [] });

      expect(lines.join("\n")).not.toContain("変える見込みのファイル");
    });

    test("gives no section for runs without a design", () => {
      expect(designOf(null)).not.toContain("設計");
    });

    const SPLIT = {
      children: [
        {
          title: "Show the results",
          description: "List the posts that match.",
          criteria: [3, 2],
          order: 2,
          dependsOn: [1],
        },
        {
          title: "Add the box",
          description: "Only the box.",
          criteria: [1],
          order: 1,
          dependsOn: [],
        },
      ],
      noSplitReason: "",
    };
    const PLAIN_DESIGN = { ...DESIGN, files: [], openQuestions: [] };

    test("prints the children of the split in their order, with their text, in a terminal", () => {
      const lines = designOf({ ...PLAIN_DESIGN, split: SPLIT });

      expect(lines.slice(lines.indexOf("  分ける案"))).toEqual([
        "  分ける案",
        "  1. Add the box",
        "  要件 1",
        "  │ Only the box.",
        "  2. Show the results",
        "  要件 2、3 · ブロック元: 1番目",
        "  │ List the posts that match.",
        "",
        "  反証: 記録なし",
      ]);
    });

    test("prints only the numbers of the children of the split outside a terminal", () => {
      const lines = designOf({ ...PLAIN_DESIGN, split: SPLIT }, false);

      expect(lines.slice(lines.indexOf("設計"))).toEqual([
        "設計",
        "  1回目 · $0.50",
        "  設計は端末でないため表示していません。端末で afktory show 12 を開いて読んでください",
        "",
        "  分ける案",
        "  1. 要件 1",
        "  2. 要件 2、3 · ブロック元: 1番目",
        "",
        "  反証: 記録なし",
      ]);
    });

    test("prints the split once, under the design, for a run with the requirements outside a terminal", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({
            requirements: REQUIREMENTS_SAMPLE,
            design: { ...PLAIN_DESIGN, split: SPLIT },
          }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        false,
      );

      expect([
        lines.filter((line) => line === "  分ける案").length,
        lines.indexOf("  分ける案") > lines.indexOf("設計"),
      ]).toEqual([1, true]);
    });

    test("prints the reason for not splitting in a terminal only", () => {
      const split = { children: [], noSplitReason: "The change is small." };

      expect([
        designOf({ ...PLAIN_DESIGN, split }).slice(-4, -2),
        designOf({ ...PLAIN_DESIGN, split }, false).join("\n"),
      ]).toEqual([
        ["  分けない理由", "  │ The change is small."],
        expect.not.stringContaining("分けない理由"),
      ]);
    });

    test("prints nothing of a split that keeps the item whole without a reason", () => {
      const lines = designOf({
        ...PLAIN_DESIGN,
        split: { children: [], noSplitReason: "" },
      });

      expect(lines.join("\n")).not.toContain("分け");
    });

    test("does not print the text of the design outside a terminal", () => {
      const lines = designOf(DESIGN, false);

      expect(lines.slice(lines.indexOf("設計"))).toEqual([
        "設計",
        "  1回目 · $0.50",
        "  設計は端末でないため表示していません。端末で afktory show 12 を開いて読んでください",
        "",
        "  反証: 記録なし",
      ]);
    });

    test("prints the note of a redo before the design of the run, in a terminal", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({
            attempt: 2,
            design: { ...DESIGN, files: [], openQuestions: [] },
            designRedo: { note: "Keep the API as it is.", entry: "screen" },
          }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        true,
      );

      expect(lines.slice(lines.indexOf("設計")).slice(0, 5)).toEqual([
        "設計",
        "  2回目 · $0.50",
        "  直してほしい点",
        "  │ Keep the API as it is.",
        "",
      ]);
    });

    test("prints the note of a redo outside a terminal, because a person wrote it", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({
            attempt: 2,
            design: DESIGN,
            designRedo: { note: "Keep the API as it is.", entry: "screen" },
          }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        false,
      );

      expect(lines.slice(lines.indexOf("設計"))).toEqual([
        "設計",
        "  2回目 · $0.50",
        "  直してほしい点",
        "  │ Keep the API as it is.",
        "",
        "  設計は端末でないため表示していません。端末で afktory show 12 を開いて読んでください",
        "",
        "  反証: 記録なし",
      ]);
    });

    test("prints the note of a redo whose design is not written yet", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({
            attempt: 2,
            design: null,
            designRedo: { note: "Keep the API as it is.", entry: "screen" },
          }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        true,
      );

      expect(lines.slice(lines.indexOf("設計"))).toEqual([
        "設計",
        "  2回目",
        "  直してほしい点",
        "  │ Keep the API as it is.",
      ]);
    });

    test("prints the note of a redo whose requirements are not written yet", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({
            attempt: 2,
            requirements: null,
            requirementsRedo: {
              note: "Keep the API as it is.",
              entry: "screen",
            },
          }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        true,
      );

      expect(lines.slice(lines.indexOf("要件"))).toEqual([
        "要件",
        "  2回目",
        "  直してほしい点",
        "  │ Keep the API as it is.",
      ]);
    });

    test("separates the designs of two runs with an empty line", () => {
      const lines = renderDetail(
        toSafe(detail({ kind: "feature", number: 12 })),
        toSafe([
          run({ attempt: 2, design: DESIGN }),
          run({ attempt: 1, design: DESIGN }),
        ]),
        toSafe([]),
        PLAIN,
        "http://127.0.0.1:23500/items/x",
        false,
      );

      expect(lines.filter((line) => line.includes("回目 · $0.50"))).toEqual([
        "  2回目 · $0.50",
        "  1回目 · $0.50",
      ]);
    });
  });

  describe("the lines of the pre-PR reviews of runs", () => {
    const HEAD = "a".repeat(40);
    const REVIEWED: Run["prePrReviews"][number] = {
      headSha: HEAD,
      outcome: "reviewed",
      reason: null,
      report: {
        outcome: "reviewed",
        stopReason: null,
        summary: "SECRET summary",
        findings: [
          {
            path: "src/a.ts",
            line: 1,
            label: "must",
            depth: null,
            aspect: null,
            title: "SECRET title",
            body: "SECRET body",
            checked: [],
          },
          {
            path: null,
            line: null,
            label: "nits",
            depth: null,
            aspect: null,
            title: "t",
            body: "b",
            checked: [],
          },
        ],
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
      costUsd: 0.75,
      activeMs: 4000,
      forcedReason: null,
      createdAt: "2026-12-04T00:20:00.000Z",
      fix: null,
    };
    const SKIPPED: Run["prePrReviews"][number] = {
      ...REVIEWED,
      headSha: "b".repeat(40),
      outcome: "skipped",
      reason: "empty_diff",
      report: null,
      costUsd: 0,
    };

    test("gives one line for each review of a run, with its head, result and cost", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [run({ prePrReviews: [REVIEWED, SKIPPED] })],
        [],
        PLAIN,
      );

      expect(lines).toContain("PR 前のレビュー");
      expect(
        lines.filter(
          (line) =>
            line.includes(" · aaaaaaa ") || line.includes(" · bbbbbbb "),
        ),
      ).toEqual([
        "  1回目 · aaaaaaa · 指摘2件（MUST 1） · $0.75",
        "  1回目 · bbbbbbb · 見送り（変更がなかったため） · $0.00",
      ]);
    });

    test("adds that the caution made the change a target, after the result", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [run({ prePrReviews: [{ ...REVIEWED, forcedReason: "caution" }] })],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  1回目 · aaaaaaa · 指摘2件（MUST 1） · 注意が必要な変更を含むため対象（設定は無効） · $0.75",
      );
    });

    test("adds that the criteria made the change a target, after the result", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [
          run({
            prePrReviews: [{ ...REVIEWED, forcedReason: "requirements" }],
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  1回目 · aaaaaaa · 指摘2件（MUST 1） · 受け入れ条件があるため対象（設定は無効） · $0.75",
      );
    });

    test("adds the count of the findings that were fixed, after the result", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [
          run({
            prePrReviews: [
              {
                ...REVIEWED,
                fix: {
                  outcome: "fixed",
                  reason: null,
                  fixedHeadSha: "f".repeat(40),
                  findings: [
                    { status: "fixed", reply: "SECRET reply" },
                    { status: "unfixed", reply: null },
                  ],
                  costUsd: 0.4,
                  activeMs: 1000,
                },
              },
            ],
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  1回目 · aaaaaaa · 指摘2件（MUST 1） · 直した1件、直していない1件 · $0.75",
      );
    });

    test("does not print the reply that the agent wrote for a fix", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [
          run({
            prePrReviews: [
              {
                ...REVIEWED,
                fix: {
                  outcome: "not_fixed",
                  reason: null,
                  fixedHeadSha: null,
                  findings: [{ status: "declined", reply: "SECRET reply" }],
                  costUsd: 0.4,
                  activeMs: 1000,
                },
              },
            ],
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("SECRET");
    });

    test("gives no section for runs without a review", () => {
      const lines = show(detail({ kind: "feature" }), [run()], [], PLAIN);

      expect(lines).not.toContain("PR 前のレビュー");
    });

    test("does not print the text that the agent wrote", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [run({ prePrReviews: [REVIEWED] })],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("SECRET");
    });
  });

  describe("the line of the change summary of a run", () => {
    const SUMMARY: Run["changeSummary"] = {
      fileCount: 12,
      addedLines: 340,
      deletedLines: 45,
      binaryFileCount: 0,
      productionLines: null,
      flags: [
        {
          kind: "dependencies",
          label: "依存",
          count: 2,
        },
      ],
    };

    test("says the size and the kinds of the change under the run", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [run({ result: "succeeded", prNumber: 7, changeSummary: SUMMARY })],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "               変更12ファイル（+340 −45） · 注意が必要な変更: 依存",
      );
    });

    test("says the same under a review of the pull request of someone else", () => {
      const lines = show(
        detail({ kind: "review" }),
        [run({ result: "succeeded", changeSummary: SUMMARY })],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "               変更12ファイル（+340 −45） · 注意が必要な変更: 依存",
      );
    });

    test("puts the line of the findings first and joins the summary to it", () => {
      const lines = show(
        detail({
          kind: "review",
          originItem: {
            id: "0192ce07-0000-7000-8000-000000000018",
            number: 18,
            title: "元の題",
          },
        }),
        [
          run({
            result: "succeeded",
            handoff: { outcome: "handed_off", findingCount: 3 },
            changeSummary: SUMMARY,
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "               指摘3件を AFK-18 の修正に渡しました · 変更12ファイル（+340 −45） · 注意が必要な変更: 依存",
      );
    });

    test("leaves the row to the reason of a failure", () => {
      const lines = show(
        detail({ kind: "review" }),
        [
          run({
            result: "failed",
            failureKind: "agent_error",
            changeSummary: SUMMARY,
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("変更12ファイル");
    });

    test("says nothing for a run that did not record it", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [run({ result: "succeeded" })],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("変更 ");
    });

    test("adds that the post-PR review was requested automatically, after the changes that need caution", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [
          run({
            result: "succeeded",
            prNumber: 7,
            changeSummary: SUMMARY,
            autoReview: {
              reasons: [{ code: "many_lines", reason: "大きい変更" }],
            },
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "               変更12ファイル（+340 −45） · 注意が必要な変更: 依存 · PR 後のレビューを自動で依頼（大きい変更）",
      );
    });

    test("cleans the text of a kind before it goes to the terminal", () => {
      const lines = show(
        detail({ kind: "feature" }),
        [
          run({
            result: "succeeded",
            changeSummary: {
              ...SUMMARY,
              flags: [{ kind: "migrations", label: "a\u001b[31mb", count: 1 }],
            },
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("\u001b");
    });
  });

  describe("the line of the findings that went to the origin item", () => {
    const ORIGIN_ITEM = {
      id: "0192ce07-0000-7000-8000-000000000018",
      number: 18,
      title: "元の題",
    };

    const STOPPED_REPORT: NonNullable<Run["reviewReport"]> = {
      outcome: "stopped",
      stopReason: "Did not read the test diff it would run.",
      summary: "総評",
      findings: [1, 2, 3].map((n) => ({
        path: "src/a.ts",
        line: n,
        label: "must" as const,
        depth: null,
        aspect: null,
        title: `title ${n}`,
        body: `body ${n}`,
        checked: [],
      })),
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha: "0123456789abcdef0123456789abcdef01234567",
      mode: "executing",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    };

    function reviewRun(handoff: Run["handoff"]) {
      return run({ result: "succeeded", handoff });
    }

    test("says that the findings went into the fix of the origin item", () => {
      const lines = show(
        detail({ kind: "review", originItem: ORIGIN_ITEM }),
        [reviewRun({ outcome: "handed_off", findingCount: 3 })],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain("指摘3件を AFK-18 の修正に渡しました");
    });

    test("says that the review stopped without running the code", () => {
      const lines = show(
        detail({ kind: "review", originItem: ORIGIN_ITEM }),
        [
          run({
            result: "succeeded",
            handoff: { outcome: "handed_off", findingCount: 3 },
            reviewReport: STOPPED_REPORT,
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "レビューはコードを動かさずに止まりましたが、指摘3件を AFK-18 の修正に渡しました",
      );
    });

    test("goes on to say that the review started again after the fix", () => {
      const lines = show(
        detail({ kind: "review", originItem: ORIGIN_ITEM }),
        [
          run({
            result: "succeeded",
            handoff: { outcome: "handed_off", findingCount: 3 },
            fixRereview: {
              outcome: "started",
              reviewOff: false,
              waiting: null,
            },
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "指摘3件を AFK-18 の修正に渡しました。修正の後にもう一度レビューを始めました",
      );
    });

    test("says that the review after the fix found nothing", () => {
      const lines = show(
        detail({ kind: "review", originItem: ORIGIN_ITEM }),
        [
          run({
            result: "succeeded",
            handoff: { outcome: "no_findings", findingCount: 0 },
            reviewPost: {
              enabled: true,
              trigger: "fix",
              followsHeadSha: null,
              rereviewsLeft: 3,
              rereviewLimit: 3,
              lineComments: null,
              requested: false,
              requestedEntry: null,
              requestable: false,
              reviewOn: true,
              threadResolves: [],
              readsCheck: null,
              readCount: 0,
              unreadFiles: null,
              post: null,
            },
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "修正の後の再レビューで指摘はありませんでした",
      );
    });

    test("says the reason that the findings did not go", () => {
      const lines = show(
        detail({ kind: "review", originItem: ORIGIN_ITEM }),
        [reviewRun({ outcome: "head_moved", findingCount: 2 })],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "指摘2件は PR の先頭がレビューしたコミットから動いていたので渡していません",
      );
    });

    test("says nothing for a review of a pull request that the factory did not make", () => {
      const lines = show(
        detail({ kind: "review", originItem: null }),
        [reviewRun({ outcome: "handed_off", findingCount: 3 })],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("渡しました");
    });

    test("says nothing for a run that has no decision", () => {
      const lines = show(
        detail({ kind: "review", originItem: ORIGIN_ITEM }),
        [reviewRun(null)],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("指摘");
    });
  });

  describe("the item that caused a bug and the bugs that were found in an item", () => {
    const LINK = {
      id: "0192ce07-0000-7000-8000-000000000016",
      number: 16,
      title: "ログインを直す",
      status: "done",
    } as const;

    test("names the item that caused a bug with its number, title and state", () => {
      const lines = show(detail({ kind: "bug", cause: LINK }), [], [], PLAIN);

      expect(lines).toContain("  原因のタスク  AFK-16 「ログインを直す」 完了");
    });

    test("names the parent of a child with its number, title and state", () => {
      const lines = show(
        detail({
          parent: {
            ...LINK,
            status: "awaiting_children",
            order: 2,
          },
        }),
        [],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  親        AFK-16 「ログインを直す」 サブタスクの完了待ち",
      );
    });

    describe("a child that waits for its siblings", () => {
      const sibling = (number: number) => ({
        ...LINK,
        id: `child-${number}`,
        number,
        title: `サブタスク ${number}`,
        status: "in_review" as const,
      });
      const waiting = detail({
        status: "todo",
        startBlocker: "predecessor_unmerged",
        siblingBlocks: {
          blockedBy: [
            { ...sibling(21), status: "done", deleted: false, merged: true },
            { ...sibling(22), deleted: true, merged: false },
          ],
          blocking: [
            { ...sibling(24), status: "todo" },
            { ...sibling(25), status: "on_hold" },
          ],
        },
      });

      test("names what blocks it and what it blocks, one per line", () => {
        const lines = show(waiting, [], [], PLAIN);
        const from = lines.findIndex((line) => line.includes("ブロック元"));

        expect(lines.slice(from, from + 4)).toEqual([
          "  ブロック元  AFK-21 「サブタスク 21」 完了",
          "              AFK-22 「サブタスク 22」 確認待ち · ごみ箱",
          "  ブロック先  AFK-24 「サブタスク 24」 着手待ち",
          "              AFK-25 「サブタスク 25」 保留",
        ]);
      });

      test("says under its state which siblings it still waits for", () => {
        expect(
          show(waiting, [], [], PLAIN).map((line) => line.trim()),
        ).toContain("AFK-22 のマージを待っています");
      });

      // `siblingBlocks` の欄を持たない古いサーバーの応答。
      test("says that it waits, without the numbers, for an old server", () => {
        const old = structuredClone(waiting);
        Reflect.deleteProperty(old, "siblingBlocks");

        expect(show(old, [], [], PLAIN).map((line) => line.trim())).toContain(
          "前のサブタスクの PR がマージされるのを待っています",
        );
      });
    });

    test("lines up the children of a parent in their order, with the approval and the progress", () => {
      const child = (number: number, order: number, blockedBy: number[]) => ({
        ...LINK,
        id: `child-${number}`,
        number,
        title: `サブタスク ${order}`,
        status: "todo" as const,
        order,
        blockedBy,
        deleted: false,
        costUsd: order,
      });
      const lines = show(
        detail({
          status: "awaiting_children",
          split: {
            runId: "run-1",
            approvedAt: "2026-12-04T00:20:00.000Z",
            approvedDigest: "d".repeat(64),
          },
          children: [
            { ...child(21, 1, []), status: "done" },
            { ...child(22, 2, []), deleted: true },
            child(23, 3, [22]),
          ],
          childrenProgress: {
            done: 1,
            total: 3,
            stalled: false,
            trashed: true,
          },
        }),
        [],
        [],
        PLAIN,
      );
      const start = lines.findIndex((line) => /^ {2}サブタスク /.test(line));

      expect(lines.slice(start, start + 4).map((line) => line.trim())).toEqual([
        expect.stringMatching(
          /^サブタスク +1 \/ 3 完了 · 合計 \$6\.00 · .+ に承認$/,
        ),
        "1. AFK-21 「サブタスク 1」 完了",
        "2. AFK-22 「サブタスク 2」 着手待ち · ごみ箱",
        "3. AFK-23 「サブタスク 3」 着手待ち · ブロック元: AFK-22",
      ]);
    });

    test("puts the parent before the origin item, in the order of the screen", () => {
      const lines = show(
        detail({
          kind: "review",
          originItem: { id: "origin", number: 3, title: "元の題" },
          parent: {
            ...LINK,
            status: "awaiting_children",
            order: 1,
          },
        }),
        [],
        [],
        PLAIN,
      );
      const index = (label: string) =>
        lines.findIndex((line) => line.trim().startsWith(label));

      expect(index("親")).toBeLessThan(index("元のタスク"));
    });

    test("shows the approval of a split without the progress when it is not read", () => {
      const lines = show(
        detail({
          split: {
            runId: "run-1",
            approvedAt: "2026-12-04T00:20:00.000Z",
            approvedDigest: "d".repeat(64),
          },
          childrenProgress: null,
        }),
        [],
        [],
        PLAIN,
      );

      expect(lines.find((line) => /^ {2}サブタスク /.test(line))).toMatch(
        / に承認$/,
      );
    });

    test("does not show the rows of a split for an item that was not split", () => {
      const lines = show(detail(), [], [], PLAIN);

      expect(lines.some((line) => /サブタスク|^ {2}親 /.test(line))).toBe(
        false,
      );
    });

    test("does not show a cause row for a bug that has no cause", () => {
      const lines = show(detail({ kind: "bug", cause: null }), [], [], PLAIN);

      expect(lines.some((line) => line.includes("原因のタスク"))).toBe(false);
    });

    test("names the bug that was found in an item", () => {
      const lines = show(detail({ defects: [LINK] }), [], [], PLAIN);

      expect(lines).toContain(
        "  見つかった不具合  AFK-16 「ログインを直す」 完了",
      );
    });

    test("lines up the bugs that were found in an item, oldest first, under one label", () => {
      const lines = show(
        detail({
          defects: [
            LINK,
            { ...LINK, number: 17, title: "表示", status: "todo" },
          ],
        }),
        [],
        [],
        PLAIN,
      );

      expect(
        lines.filter(
          (line) => line.includes("AFK-16") || line.includes("AFK-17"),
        ),
      ).toEqual([
        "  見つかった不具合  AFK-16 「ログインを直す」 完了",
        "                    AFK-17 「表示」 着手待ち",
      ]);
    });

    test("does not show a bugs row for an item that has none", () => {
      const lines = show(detail({ defects: [] }), [], [], PLAIN);

      expect(lines.some((line) => line.includes("見つかった不具合"))).toBe(
        false,
      );
    });

    test("cuts a long title to one line", () => {
      const lines = show(
        detail({ kind: "bug", cause: { ...LINK, title: "あ".repeat(60) } }),
        [],
        [],
        PLAIN,
      );

      expect(lines.find((line) => line.includes("原因のタスク"))).toBe(
        `  原因のタスク  AFK-16 「${"あ".repeat(19)}…」 完了`,
      );
    });

    test("shows a title with control characters on one line", () => {
      const lines = show(
        detail({ kind: "bug", cause: { ...LINK, title: "a\u001b[2Jb" } }),
        [],
        [],
        PLAIN,
      );

      expect(lines.find((line) => line.includes("原因のタスク"))).not.toContain(
        "\u001b",
      );
    });
  });

  test("does not show an origin row for a review item that has no origin", () => {
    const lines = show(
      detail({ kind: "review", originItem: null }),
      [],
      [],
      PLAIN,
    );

    expect(lines.some((line) => line.includes("元のタスク"))).toBe(false);
  });

  test("does not show the entry of an item added on the screen", () => {
    const lines = show(detail({ source: "ui" }), [], [], PLAIN);

    expect(lines.some((line) => line.includes("追加元"))).toBe(false);
  });

  test("names the entry of an item added through MCP", () => {
    const lines = show(detail({ source: "mcp" }), [], [], PLAIN);

    expect(lines).toContain("  追加元    MCP");
  });

  test("names the pull request that an audit looks at, with its reference and URL", () => {
    const lines = show(
      detail({
        kind: "investigation",
        source: "audit",
        pullRequest: {
          repository: "acme/blog",
          number: 12,
          url: "https://github.com/acme/blog/pull/12",
        },
      }),
      [],
      [],
      PLAIN,
    );

    expect(lines).toContain(
      "  追加元    監査 acme/blog#12 https://github.com/acme/blog/pull/12",
    );
  });

  test("names the Issue that an item came from, with its reference and URL", () => {
    const lines = show(
      detail({
        source: "github_issue",
        issue: {
          repository: "acme/blog",
          number: 12,
          url: "https://github.com/acme/blog/issues/12",
          changes: null,
        },
      }),
      [],
      [],
      PLAIN,
    );

    expect(lines).toContain(
      "  追加元    GitHub の Issue acme/blog#12 https://github.com/acme/blog/issues/12",
    );
  });

  describe("the changes of the Issue", () => {
    const FROM_ISSUE = {
      repository: "acme/blog",
      number: 12,
      url: "https://github.com/acme/blog/issues/12",
    };

    const MERGED_RUN = run({
      attempt: 2,
      result: "succeeded",
      prNumber: 7,
      prUrl: "https://github.com/acme/blog/pull/7",
    });

    test.each([
      ["waiting", "CI を待っています"],
      ["pending", "CI が終わっていません"],
      ["passed", "CI が通りました"],
      ["failed", "CI が失敗しました"],
      ["none", "CI なし"],
    ] as const)(
      "tells the state %s of the CI after the merge in the row of the merge",
      (postMerge, text) => {
        const lines = show(
          detail({ number: 16, postMerge }),
          [MERGED_RUN],
          [],
          PLAIN,
        );

        expect(lines).toContain(`  マージ後  ${text}`);
      },
    );

    test("tells how to finish an item whose CI failed, with the number of the run that made the pull request", () => {
      const lines = show(
        detail({
          number: 16,
          status: "merge_checking",
          postMerge: "failed",
          confirmRunId: MERGED_RUN.id,
        }),
        [MERGED_RUN],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "            確認したら: afktory confirm 16 --run 2",
      );
    });

    test("names the run that made the pull request even when a later run is the newest", () => {
      const lines = show(
        detail({
          number: 16,
          status: "merge_checking",
          postMerge: "failed",
          confirmRunId: MERGED_RUN.id,
        }),
        [{ ...MERGED_RUN, id: "run-fix", attempt: 3 }, MERGED_RUN],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "            確認したら: afktory confirm 16 --run 2",
      );
    });

    test.each([
      ["failed", postMergeBandText("ci_failed")],
      ["failed_unwatched", postMergeBandText("ci_failed", true)],
      ["pending", postMergeBandText("ci_pending")],
    ] as const)(
      "tells what happened and what to do after the CI %s, as the band of the screen does",
      (postMerge, text) => {
        const lines = show(
          detail({ number: 16, status: "merge_checking", postMerge }),
          [MERGED_RUN],
          [],
          PLAIN,
        );

        expect(lines).toContain(`            ${text}`);
      },
    );

    test.each([
      ["failed", "!"],
      ["failed_unwatched", "!"],
      ["pending", "!"],
      ["waiting", "›"],
    ] as const)(
      "marks the status as the list does while the CI is %s",
      (postMerge, mark) => {
        const lines = show(
          detail({ number: 16, status: "merge_checking", postMerge }),
          [MERGED_RUN],
          [],
          { ...PLAIN, style: createStyle(false, true) },
        );

        expect(
          lines.some((line) => line.includes(`${mark} マージ後の CI 待ち`)),
        ).toBe(true);
      },
    );

    test("says nothing more than the row while the CI is only awaited", () => {
      const lines = show(
        detail({ number: 16, status: "merge_checking", postMerge: "waiting" }),
        [MERGED_RUN],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("完了にしてください"))).toBe(
        false,
      );
    });

    test("does not tell how to finish an item that only waits for the CI", () => {
      const lines = show(
        detail({ number: 16, status: "merge_checking", postMerge: "waiting" }),
        [MERGED_RUN],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("afktory confirm"))).toBe(
        false,
      );
    });

    test("tells in one line what changed, with the command to acknowledge", () => {
      const lines = show(
        detail({
          number: 16,
          source: "github_issue",
          issue: {
            ...FROM_ISSUE,
            changes: {
              bodyEditedAt: "2026-12-10T09:00:00.000Z",
              newComments: 2,
              latestAt: "2026-12-10T10:00:00.000Z",
            },
          },
        }),
        [],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "            元の Issue は、本文が編集され、新しいコメントが2件あります。確認したら: afktory mark-issue-seen 16",
      );
    });

    test("tells nothing when there is no change", () => {
      const lines = show(
        detail({
          source: "github_issue",
          issue: { ...FROM_ISSUE, changes: null },
        }),
        [],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("元の Issue は、"))).toBe(
        false,
      );
    });
  });

  test("names only the origin of an item from an Issue whose link is gone", () => {
    const lines = show(detail({ source: "github_issue" }), [], [], PLAIN);

    expect(lines).toContain("  追加元    GitHub の Issue");
  });

  test("says that there is no description and no run", () => {
    const lines = show(detail(), [], [], PLAIN);

    expect(lines.slice(-5)).toEqual([
      "説明",
      "  説明はありません。",
      "",
      "実行",
      "  実行はまだありません。",
    ]);
  });

  test("tells why a waiting item cannot start under its status", () => {
    const item = detail({ status: "todo", startBlocker: "no_product" });

    const lines = show(item, [], [], PLAIN);

    expect(lines.slice(2, 5)).toEqual([
      "  種別      機能",
      "  状態      着手待ち",
      "            プロダクトを選んでください",
    ]);
  });

  test("tells why the factory canceled an item under its status", () => {
    const item = detail({ status: "canceled", cancelReason: "issue_closed" });

    const lines = show(item, [], [], PLAIN);

    expect(lines.slice(2, 5)).toEqual([
      "  種別      機能",
      "  状態      中止",
      "            Issue が閉じられたので中止しました。",
    ]);
  });

  test("tells why a person completed an item without a change under its status", () => {
    const item = detail({ status: "done", doneReason: "no_change_needed" });

    const lines = show(item, [], [], PLAIN);

    expect(lines.slice(2, 5)).toEqual([
      "  種別      機能",
      "  状態      完了",
      "            変更不要として完了にしました。",
    ]);
  });

  test.each([
    ["reply", "指摘への返信を受けてもう一度レビューします。"],
    ["relabel", "ラベルが付け直されたのでもう一度レビューします。"],
  ] as const)(
    "tells that a review item waits for a re-review under its status (%s)",
    (rereviewPending, text) => {
      const item = detail({
        kind: "review",
        status: "todo",
        startBlocker: null,
        rereviewPending,
      });

      const lines = show(item, [], [], PLAIN);

      expect(lines.slice(2, 5)).toEqual([
        "  種別      レビュー",
        "  状態      着手待ち",
        `            ${text}`,
      ]);
    },
  );

  test("tells that a reported review item waits for the fix of its findings", () => {
    const item = detail({
      kind: "review",
      status: "reported",
      findingFixWait: "fix_running",
    });

    const lines = show(item, [], [], PLAIN);

    expect(lines[4]).toBe("            指摘を直す修正を実行しています。");
  });

  test("tells that a reported review item keeps a re-label that waits for the post", () => {
    const item = detail({
      kind: "review",
      status: "reported",
      relabelKept: true,
    });

    const lines = show(item, [], [], PLAIN);

    expect(lines[4]).toBe(
      "            ラベルが付け直されました。レビューの投稿が終わったら、もう一度レビューします。",
    );
  });

  test.each([
    ["pr_merged", "PR がマージされたので完了にしました。"],
    ["pr_closed", "PR が閉じられたので完了にしました。"],
    ["review_clean", "指摘がなかったので完了にしました。"],
    ["audit_clean", "問題なしだったので、ファクトリーが完了にしました。"],
    [
      "audit_recorded",
      "見つかった問題を記録して、ファクトリーが完了にしました。",
    ],
  ] as const)(
    "tells why the factory finished an item (%s)",
    (doneReason, text) => {
      const item = detail({ status: "done", doneReason });

      const lines = show(item, [], [], PLAIN);

      expect(lines[4]).toBe(`            ${text}`);
    },
  );

  test.each([
    ["keep_open", "元の Issue は開いたままです。"],
    ["pending", "元の Issue をこれから閉じます。"],
    ["closed", "元の Issue も閉じました。"],
    ["failed", "元の Issue は閉じられませんでした。GitHub で閉じてください。"],
  ] as const)(
    "tells what became of the Issue that is %s",
    (issueClose, text) => {
      const item = detail({
        status: "done",
        doneReason: "no_change_needed",
        issueClose,
      });

      const lines = show(item, [], [], PLAIN);

      expect(lines[4]).toBe(
        `            変更不要として完了にしました。${text}`,
      );
    },
  );

  test("tells nothing under the status of an item that a person canceled", () => {
    const item = detail({ status: "canceled", cancelReason: null });

    const lines = show(item, [], [], PLAIN);

    expect(lines.slice(2, 4)).toEqual(["  種別      機能", "  状態      中止"]);
  });

  test("shows the phase and the elapsed time of a running item", () => {
    const item = detail({ status: "running" });
    const running = run({
      result: "running",
      phase: "implementing",
      startedAt: "2026-12-07T03:00:00.000Z",
      finishedAt: null,
    });

    const lines = show(item, [running], [], PLAIN);

    expect(lines).toContain("            実装 · 30分");
  });

  test("counts the elapsed time of a running run from the clock", () => {
    const item = detail({ status: "running" });
    const running = run({
      result: "running",
      phase: "implementing",
      startedAt: "2026-12-07T03:00:00.000Z",
      pausedMs: 10 * 60_000,
      finishedAt: null,
    });

    const lines = show(item, [running], [], PLAIN);

    expect(lines.at(-1)).toBe(
      "  1回目  進行中  実装 · 12月7日 12:00 · 20分 · $1.23",
    );
  });

  test("shows the time from the start to the end with the paused time of a finished run", () => {
    const item = detail({ status: "in_review" });
    const finished = run({
      startedAt: "2026-12-07T01:43:00.000Z",
      finishedAt: "2026-12-07T01:49:00.000Z",
      activeMs: 104_190,
      pausedMs: 233_062,
    });

    const lines = show(item, [finished], [], PLAIN);

    expect(lines.at(-1)).toBe(
      "  1回目  成功  実装 · 12月7日 10:43 · 6分（うち一時停止3分） · $1.23",
    );
  });

  test("does not show the previous run as the current one for a waiting item", () => {
    const item = detail({ status: "todo" });
    const previous = run({
      result: "failed",
      failureKind: "agent_error",
      prNumber: 9,
      prUrl: "https://github.com/acme/web/pull/9",
    });

    const lines = show(item, [previous], [], PLAIN);

    expect(lines.some((line) => line.includes("  PR  "))).toBe(false);
  });

  test("says that the product is undecided", () => {
    const lines = show(detail({ productId: null }), [], [STORE], PLAIN);

    expect(lines).toContain("  プロダクト  未定");
  });

  test("leaves out the product rows when there is no product", () => {
    const lines = show(detail({ productId: null }), [], [], PLAIN);

    expect(lines.some((line) => line.includes("プロダクト"))).toBe(false);
  });

  test("leaves out the product row for a product that is not listed", () => {
    const lines = show(detail({ productId: "gone" }), [], [STORE], PLAIN);

    expect(lines.some((line) => line.includes("プロダクト"))).toBe(false);
  });

  test("says that the repository is undecided when the product has several", () => {
    const item = detail({ productId: "p-store", repository: null });

    const lines = show(item, [], [STORE], PLAIN);

    expect(lines).toContain("  リポジトリ  未定");
  });

  test("leaves out the repository row when the product has one", () => {
    const single = product({ id: "p-one", repositories: ["acme/web"] });
    const item = detail({ productId: "p-one", repository: null });

    const lines = show(item, [], [single], PLAIN);

    expect(lines.some((line) => line.includes("リポジトリ"))).toBe(false);
  });

  test("removes control characters from the title and the description", () => {
    const item = detail({
      title: "a\u001b[2Jb",
      description: "line\u001b]0;x\u0007\nnext",
    });

    const lines = show(item, [], [], PLAIN);

    expect([lines[0], lines.at(-5), lines.at(-4)]).toEqual([
      "AFK-1  a[2Jb",
      "  │ line]0;x",
      "  │ next",
    ]);
  });

  test("puts a border on every line of the description", () => {
    const item = detail({ description: "one\n\n  two\nthree" });

    const lines = show(item, [], [], PLAIN);

    expect(descriptionOf(lines)).toEqual([
      "  │ one",
      "  │",
      "  │   two",
      "  │ three",
    ]);
  });

  test("cannot fake the next section from inside the description", () => {
    const item = detail({ description: "終わり\n\n実行 (9)\n  1回目  成功" });

    const lines = show(item, [], [], PLAIN);

    expect(lines.filter((line) => line.startsWith("実行"))).toEqual(["実行"]);
  });

  test("breaks a long line of the description and keeps the border on each piece", () => {
    const item = detail({ description: "機能を足して整える" });

    const lines = show(item, [], [], { ...PLAIN, width: 11 });

    expect(descriptionOf(lines)).toEqual([
      "  │ 機能を",
      "  │ 足して",
      "  │ 整える",
    ]);
  });

  test("does not break an English word of the description", () => {
    const item = detail({ description: "aaaa bbbb cccc" });

    const lines = show(item, [], [], { ...PLAIN, width: 15 });

    expect(descriptionOf(lines)).toEqual(["  │ aaaa bbbb", "  │ cccc"]);
  });

  test("aligns a wrapped bullet of the description under its text", () => {
    const item = detail({
      description: "- aaaa bbbb cccc dddd eeee ffff gggg",
    });

    const lines = show(item, [], [], { ...PLAIN, width: 30 });

    expect(descriptionOf(lines)).toEqual([
      "  │ - aaaa bbbb cccc dddd",
      "  │   eeee ffff gggg",
    ]);
  });

  test("puts the quote mark on a wrapped quote of the description", () => {
    const item = detail({ description: "> aaaa bbbb cccc dddd eeee ffff" });

    const lines = show(item, [], [], { ...PLAIN, width: 24 });

    expect(descriptionOf(lines)).toEqual([
      "  │ > aaaa bbbb cccc",
      "  │ > dddd eeee ffff",
    ]);
  });

  test("keeps a line of the description within 100 columns on a wider terminal", () => {
    const item = detail({ description: "word ".repeat(60) });

    const lines = show(item, [], [], { ...PLAIN, width: 200 });

    expect(widest(descriptionOf(lines))).toBeLessThanOrEqual(100);
  });

  test("keeps a line of the description within the width of a narrow terminal", () => {
    const item = detail({ description: "word ".repeat(60) });

    const lines = show(item, [], [], { ...PLAIN, width: 40 });

    expect(widest(descriptionOf(lines))).toBeLessThanOrEqual(40);
  });

  test("makes the heading and the bold text of the description bold when color is on", () => {
    const item = detail({ description: "## 目的\n\na **b** c" });

    const lines = show(item, [], [], {
      ...PLAIN,
      style: createStyle(true),
      width: 60,
    });

    expect(lines.filter((line) => line.includes("│"))).toEqual([
      "  \u001b[2m│\u001b[22m \u001b[1m目的\u001b[22m",
      "  \u001b[2m│\u001b[22m",
      "  \u001b[2m│\u001b[22m a \u001b[1mb\u001b[22m c",
    ]);
  });

  test("leaves the Markdown of the description as written when color is off", () => {
    const item = detail({ description: "## 目的\na **b** c" });

    const lines = show(item, [], [], {
      ...PLAIN,
      style: createStyle(false, true),
      width: 60,
    });

    expect(descriptionOf(lines)).toEqual(["  │ ## 目的", "  │ a **b** c"]);
  });

  test("leaves the Markdown of the description as written when the output is not a terminal", () => {
    const item = detail({ description: "## 目的\na **b** c" });

    const lines = show(item, [], [], { ...PLAIN, style: createStyle(false) });

    expect(descriptionOf(lines)).toEqual(["  │ ## 目的", "  │ a **b** c"]);
  });

  test("cannot get out of the border with Markdown that does not end", () => {
    const item = detail({ description: "**終わらない\n\n実行 (9)\n```\n" });

    const lines = show(item, [], [], {
      ...PLAIN,
      style: createStyle(true),
      width: 60,
    });

    expect(
      lines.filter((line) => line === "\u001b[1m実行\u001b[22m"),
    ).toHaveLength(1);
  });

  test("cannot fake the next section with a line that wraps at the terminal width", () => {
    const item = detail({ description: `${" ".repeat(8)}実行 (9)` });

    const lines = show(item, [], [], { ...PLAIN, width: 12 });

    expect(lines.filter((line) => line.startsWith("実行"))).toEqual(["実行"]);
  });

  // 描いた行が、端末の幅を超えないか。全角か半角か決まらない文字は、全角と数える。
  const widest = (lines: readonly string[]) =>
    Math.max(
      ...lines.map((line) => displayWidth(line, { ambiguousWide: true })),
    );

  test("cannot get past the edge of the terminal with a line of tabs", () => {
    const item = detail({ description: `${"\t".repeat(30)}実行 (9)` });

    const lines = show(item, [], [], { ...PLAIN, width: 40 });

    expect(widest(descriptionOf(lines))).toBeLessThanOrEqual(40);
  });

  test("keeps the border on every piece of a line of tabs", () => {
    const item = detail({ description: `${"\t".repeat(30)}x` });

    const lines = show(item, [], [], { ...PLAIN, width: 40 });

    expect(descriptionOf(lines).every((line) => line.startsWith("  │"))).toBe(
      true,
    );
  });

  test("leaves no tab in what it prints for a terminal", () => {
    const item = detail({ description: "a\tb" });

    const lines = show(item, [], [], { ...PLAIN, width: 40 });

    expect(descriptionOf(lines).join("")).not.toContain("\t");
  });

  test("expands a tab from the column after the border", () => {
    const item = detail({ description: "a\tb" });

    const lines = show(item, [], [], { ...PLAIN, width: 40 });

    expect(descriptionOf(lines)).toEqual(["  │ a  b"]);
  });

  test("cannot get past the edge of the terminal with characters of an ambiguous width", () => {
    const item = detail({ description: `${"─".repeat(60)}` });

    const lines = show(item, [], [], { ...PLAIN, width: 40 });

    expect(widest(descriptionOf(lines))).toBeLessThanOrEqual(40);
  });

  test("keeps the tabs of the description when it is not written to a terminal", () => {
    const item = detail({ description: "a\tb" });

    const lines = show(item, [], [], PLAIN);

    expect(descriptionOf(lines)).toEqual(["  │ a\tb"]);
  });

  test("dims the border when color is on", () => {
    const item = detail({ description: "a" });

    const lines = show(item, [], [], { ...PLAIN, style: createStyle(true) });

    expect(lines.at(-4)).toBe("  \u001b[2m│\u001b[22m a");
  });

  test("tells what to do under the reason of a failed item", () => {
    const failed = run({ result: "failed", failureKind: "agent_error" });

    const lines = show(detail({ status: "failed" }), [failed], [], PLAIN);

    const reason = lines.findIndex((line) =>
      line.endsWith("エージェントが異常終了しました"),
    );
    expect(lines[reason + 1]?.trim()).toBe(
      "下の出力と Claude のログインを確認してから、やり直してください。",
    );
  });

  test("tells why a paused run stopped", () => {
    const item = detail({ status: "paused" });
    const paused = run({
      result: "paused",
      phase: "verifying",
      pauseReason: "factory_stopped",
    });

    const lines = show(item, [paused], [], PLAIN);

    expect(lines.at(-1)).toBe("                   実行が途切れました");
  });

  test("tells that a redo of the design waits to start, not that it waits for a resume", () => {
    const paused = run({
      result: "paused",
      phase: "designing",
      pauseReason: "design_redo",
      resumeRequested: true,
    });

    const lines = show(detail({ status: "paused" }), [paused], [], PLAIN);

    expect(lines.at(-1)).toBe(
      "                   設計の書き直しを待っています",
    );
  });

  describe("a run that waits at the gate after the requirements", () => {
    const waiting = (overrides: Parameters<typeof run>[0] = {}) =>
      run({
        result: "paused",
        phase: "defining_requirements",
        pauseReason: "requirements_review",
        requirements: REQUIREMENTS_SAMPLE,
        ...overrides,
      });

    test("calls the item and the run the same as the screen does", () => {
      const lines = show(detail({ status: "paused" }), [waiting()], [], PLAIN);

      expect(lines.filter((line) => line.includes("確認待ち"))).toHaveLength(2);
    });

    test("marks the item as waiting for the person until it is approved", () => {
      const markOf = (resumeRequested: boolean) =>
        show(detail({ status: "paused" }), [waiting({ resumeRequested })], [], {
          ...PLAIN,
          style: createStyle(false, true),
        }).find((line) => line.includes("確認待ち"));

      expect([
        markOf(false)?.includes("!"),
        markOf(true)?.includes("!"),
      ]).toEqual([true, false]);
    });

    test("tells that the item waits for the check of the requirements", () => {
      const lines = show(detail({ status: "paused" }), [waiting()], [], PLAIN);

      expect(lines).toContain("                   要件の確認を待っています");
    });

    test("tells that the approval is done on the screen", () => {
      const lines = show(detail({ status: "paused" }), [waiting()], [], PLAIN);

      expect(lines).toContain(
        "            承認は、画面の「この要件で進める」で行います",
      );
    });

    test("does not advertise an approval that the server would refuse without the requirements", () => {
      const lines = show(
        detail({ status: "paused" }),
        [waiting({ requirements: null })],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("この要件で進める"))).toBe(
        false,
      );
    });

    test("does not tell it again after the approval asked to resume", () => {
      const lines = show(
        detail({ status: "paused" }),
        [waiting({ resumeRequested: true })],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("この要件で進める"))).toBe(
        false,
      );
    });
  });

  describe("a run that waits at the gate after the design", () => {
    const waiting = (overrides: Parameters<typeof run>[0] = {}) =>
      run({
        result: "paused",
        phase: "designing",
        pauseReason: "design_review",
        design: DESIGN_SAMPLE,
        ...overrides,
      });

    test("tells that the item waits for the check of the design", () => {
      const lines = show(detail({ status: "paused" }), [waiting()], [], PLAIN);

      expect(lines).toContain("                   設計の確認を待っています");
    });

    test("says why the factory does not go on after the approval, under the state and under the run", () => {
      const lines = show(
        detail({ status: "paused", continuationWait: "usage_limited" }),
        [waiting({ resumeRequested: true })],
        [],
        PLAIN,
      );

      expect(
        lines.filter(
          (line) =>
            line.trim() ===
            "承認しました。利用の上限に達しているため続きはまだ始めません。解除されると始めます",
        ),
      ).toHaveLength(2);
      expect(lines.join("\n")).not.toContain("実行の枠");
    });

    test("does not say when it goes on after the approval while the repository cannot be used", () => {
      const lines = show(
        detail({
          status: "paused",
          startBlocker: "no_push",
          continuationWait: "update_pending",
        }),
        [waiting({ resumeRequested: true })],
        [],
        PLAIN,
      ).map((line) => line.trim());

      expect(lines).toContain("リポジトリに push できません");
      expect(lines).toContain(
        "承認しました。リポジトリを使えないため続きはまだ始めません",
      );
      expect(lines.join("\n")).not.toContain("更新が終わると");
    });

    test("tells that the approval is done on the screen", () => {
      const lines = show(detail({ status: "paused" }), [waiting()], [], PLAIN);

      expect(lines).toContain(
        "            承認は、画面の「この設計で進める」で行います",
      );
    });

    test("tells that the approval splits the item when the design proposes children", () => {
      const lines = show(
        detail({ status: "paused" }),
        [
          waiting({
            design: {
              ...DESIGN_SAMPLE,
              split: {
                children: [
                  {
                    title: "T",
                    description: "D",
                    criteria: [1],
                    order: 1,
                    dependsOn: [],
                  },
                ],
                noSplitReason: "",
              },
            },
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "            承認は、画面の「分けて進める」で行います",
      );
    });

    // 承認の案内の文。端末の幅で折れた行は、つなぐ。
    const hintOf = (runs: readonly ReturnType<typeof run>[]) => {
      const lines = show(detail({ status: "paused" }), [...runs], [], PLAIN);
      const text = lines.map((line) => line.trim()).join("");
      return /承認は、画面の「[^」]*」で行います(。承認すると、要件と設計の両方を承認します。)?/.exec(
        text,
      )?.[0];
    };
    const COMBINED_HINT =
      "承認は、画面の「この設計で進める」で行います。承認すると、要件と設計の両方を承認します。";

    test("tells that the approval also approves the requirements that nobody approved", () => {
      expect(hintOf([waiting({ requirements: REQUIREMENTS_SAMPLE })])).toBe(
        COMBINED_HINT,
      );
    });

    test("tells it for a redo of the design, whose requirements are in the earlier run", () => {
      expect(
        hintOf([
          waiting({
            id: "run-2",
            attempt: 2,
            designRedo: { note: "Smaller", entry: "screen" },
          }),
          run({
            id: "run-1",
            attempt: 1,
            result: "canceled",
            requirements: REQUIREMENTS_SAMPLE,
          }),
        ]),
      ).toBe(COMBINED_HINT);
    });

    test("tells only the approval of the design after the requirements were approved", () => {
      expect(
        hintOf([
          waiting({
            requirements: {
              ...REQUIREMENTS_SAMPLE,
              approvedAt: "2026-12-04T09:20:00.000Z",
            },
          }),
        ]),
      ).toBe("承認は、画面の「この設計で進める」で行います");
    });

    test("does not advertise an approval that the server would refuse without the design", () => {
      const lines = show(
        detail({ status: "paused" }),
        [waiting({ design: null })],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("この設計で進める"))).toBe(
        false,
      );
    });

    test("does not tell it again after the approval asked to resume", () => {
      const lines = show(
        detail({ status: "paused" }),
        [waiting({ resumeRequested: true })],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("この設計で進める"))).toBe(
        false,
      );
    });

    test("does not tell it while the item is not paused", () => {
      const lines = show(detail({ status: "running" }), [waiting()], [], PLAIN);

      expect(lines.some((line) => line.includes("この設計で進める"))).toBe(
        false,
      );
    });

    test("does not tell it for a pause for another reason", () => {
      const lines = show(
        detail({ status: "paused" }),
        [waiting({ pauseReason: "factory_stopped" })],
        [],
        PLAIN,
      );

      expect(lines.some((line) => line.includes("この設計で進める"))).toBe(
        false,
      );
    });
  });

  describe("a change request that waits", () => {
    const WAITING = detail({
      status: "in_review",
      description: "説明",
      changeRequest: {
        entries: [
          {
            id: "e-1",
            kind: "screen",
            github: null,
            finding: null,
            body: "名前を直す。\n\n実行\n  偽の節",
            reply: null,
          },
        ],
        requestedAt: "2026-12-07T03:00:00.000Z",
        willStart: true,
        wait: null,
        ...REQUEST_ANSWERS,
      },
    });

    test("puts the request between the description and the runs", () => {
      const lines = show(WAITING, [run()], [], PLAIN);

      expect(lines.slice(lines.indexOf("修正依頼"))).toEqual([
        "修正依頼",
        "  順番待ち · 12月7日 12:00に依頼",
        "  │ 名前を直す。",
        "  │",
        "  │ 実行",
        "  │   偽の節",
        "",
        "実行 1",
        expect.any(String),
      ]);
    });

    test("separates the entries of a request with an empty line", () => {
      const lines = show(
        detail({
          status: "in_review",
          changeRequest: {
            entries: [
              {
                id: "e-1",
                kind: "screen",
                github: null,
                finding: null,
                body: "一つ目",
                reply: null,
              },
              {
                id: "e-2",
                kind: "screen",
                github: null,
                finding: null,
                body: "二つ目",
                reply: null,
              },
            ],
            requestedAt: "2026-12-07T03:00:00.000Z",
            willStart: true,
            wait: null,
            ...REQUEST_ANSWERS,
          },
        }),
        [],
        [],
        PLAIN,
      );

      const start = lines.indexOf("修正依頼") + 2;
      expect(lines.slice(start, start + 3)).toEqual([
        "  │ 一つ目",
        "  │",
        "  │ 二つ目",
      ]);
    });

    test("shows nothing when no request waits", () => {
      const lines = show(detail({ status: "in_review" }), [], [], PLAIN);

      expect(lines).not.toContain("修正依頼");
    });

    test("says that the request has no content", () => {
      const lines = show(
        detail({
          changeRequest: {
            entries: [
              {
                id: "e-1",
                kind: "screen",
                github: null,
                finding: null,
                body: "  ",
                reply: null,
              },
            ],
            requestedAt: "2026-12-07T03:00:00.000Z",
            willStart: true,
            wait: null,
            ...REQUEST_ANSWERS,
          },
        }),
        [],
        [],
        PLAIN,
      );

      expect(lines).toContain("  内容はありません。");
    });
  });

  describe("the replies to a change request", () => {
    const REQUESTED_AT = "2026-12-07T03:00:00.000Z";

    function revisionWith(
      entries: readonly {
        body: string;
        reply: { kind: "fix" | "answer" | "decline"; body: string } | null;
        post?: ReplyPost;
      }[],
      notice: ReplyPost | null = null,
    ) {
      return run({
        id: "run-2",
        attempt: 2,
        originRunId: "run-1",
        changeRequest: {
          entries: entries.map((entry, index) => ({
            id: `e-${index + 1}`,
            kind: "screen" as const,
            github: null,
            finding: null,
            body: entry.body,
            reply:
              entry.reply === null
                ? null
                : {
                    ...entry.reply,
                    repliedAt: REQUESTED_AT,
                    post: entry.post ?? null,
                  },
          })),
          requestedAt: REQUESTED_AT,
          notice,
        },
      });
    }

    // 実行の表の後ろの、答えの節の行。
    function sectionOf(lines: readonly string[]) {
      return lines.slice(lines.indexOf("修正依頼の答え"));
    }

    const ANSWERED = revisionWith([
      {
        body: "なぜこの名前ですか?",
        reply: { kind: "answer", body: "意図した名前です。" },
      },
    ]);

    test("puts the request and its reply after the runs", () => {
      const lines = show(
        detail({ status: "in_review" }),
        [ANSWERED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toEqual([
        "修正依頼の答え",
        "  2回目 · 12月7日 12:00に依頼",
        "  │ なぜこの名前ですか?",
        "  回答",
        "  │ 意図した名前です。",
      ]);
    });

    test("tells below the reply that it was posted to GitHub, with the link", () => {
      const revision = revisionWith([
        {
          body: "なぜですか?",
          reply: { kind: "answer", body: "意図です。" },
          post: {
            state: "posted",
            reason: null,
            url: "https://github.com/acme/web/pull/7#issuecomment-9",
            retry: false,
            thread: null,
          },
        },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(-2)).toEqual([
        "  │ 意図です。",
        "  GitHub に返信しました · https://github.com/acme/web/pull/7#issuecomment-9",
      ]);
    });

    test("tells below the post that the thread was resolved", () => {
      const revision = revisionWith([
        {
          body: "直して",
          reply: { kind: "fix", body: "直しました。" },
          post: {
            state: "posted",
            reason: null,
            url: null,
            retry: false,
            thread: { state: "resolved", reason: null, retry: false },
          },
        },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(-2)).toEqual([
        "  GitHub に返信しました",
        "  スレッドを解決しました",
      ]);
    });

    test("tells below the post that the thread was left open because someone else wrote in it", () => {
      const revision = revisionWith([
        {
          body: "直して",
          reply: { kind: "fix", body: "直しました。" },
          post: {
            state: "posted",
            reason: null,
            url: null,
            retry: false,
            thread: {
              state: "skipped",
              reason: "thread_has_replies",
              retry: false,
            },
          },
        },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).at(-1)).toBe(
        "  スレッドを解決していません（ほかの人の返信があるため）",
      );
    });

    test("tells below the reply why it was held", () => {
      const revision = revisionWith([
        {
          body: "なぜですか?",
          reply: { kind: "answer", body: "意図です。" },
          post: {
            state: "held",
            reason: "leak_found",
            url: null,
            retry: false,
            thread: null,
          },
        },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).at(-1)).toBe(
        "  GitHub への返信を止めました（本文から秘密の値らしきものが見つかったため）",
      );
    });

    test("tells the notice of a failed request after its entries", () => {
      const revision = revisionWith([{ body: "直して", reply: null }], {
        state: "posted",
        reason: null,
        url: null,
        retry: false,
        thread: null,
      });

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toEqual([
        "修正依頼の答え",
        "  2回目 · 12月7日 12:00に依頼",
        "  │ 直して",
        "",
        "  GitHub に失敗の知らせを投稿しました",
      ]);
    });

    test("separates the table of the runs from the section with an empty line", () => {
      const lines = show(
        detail({ status: "in_review" }),
        [ANSWERED],
        [],
        PLAIN,
      );

      expect(lines.at(lines.indexOf("修正依頼の答え") - 1)).toBe("");
    });

    test.each([
      ["fix", "修正"],
      ["answer", "回答"],
      ["decline", "見送り"],
    ] as const)("names a reply of the kind %s as %s", (kind, name) => {
      const revision = revisionWith([
        { body: "依頼", reply: { kind, body: "答え" } },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain(`  ${name}`);
    });

    test("keeps the lines of a multiline reply inside the border", () => {
      const revision = revisionWith([
        {
          body: "依頼",
          reply: { kind: "decline", body: "一行目\n\n実行\n  偽の節" },
        },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(-4)).toEqual([
        "  │ 一行目",
        "  │",
        "  │ 実行",
        "  │   偽の節",
      ]);
    });

    test("shows the entries that have no reply, and leaves a gap between the entries", () => {
      const revision = revisionWith([
        { body: "一つ目", reply: { kind: "fix", body: "直しました" } },
        { body: "二つ目", reply: null },
      ]);

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(2)).toEqual([
        "  │ 一つ目",
        "  修正",
        "  │ 直しました",
        "",
        "  │ 二つ目",
      ]);
    });

    test("dims the title of the reply when color is on", () => {
      const lines = show(detail({ status: "in_review" }), [ANSWERED], [], {
        ...PLAIN,
        style: createStyle(true),
      });

      expect(lines).toContain("  \u001b[2m回答\u001b[22m");
    });

    test("writes a section for each run that has a reply, the newest first", () => {
      const older = { ...ANSWERED, id: "run-3", attempt: 3 };
      const lines = show(
        detail({ status: "in_review" }),
        [older, ANSWERED],
        [],
        PLAIN,
      );

      expect(lines.filter((line) => line === "修正依頼の答え")).toHaveLength(2);
    });

    test("leaves out a revision run whose entries have no reply", () => {
      const failed = revisionWith([{ body: "依頼", reply: null }]);

      const lines = show(detail({ status: "failed" }), [failed], [], PLAIN);

      expect(lines).not.toContain("修正依頼の答え");
    });

    test("leaves out a run without a change request", () => {
      const lines = show(detail({ status: "in_review" }), [run()], [], PLAIN);

      expect(lines).not.toContain("修正依頼の答え");
    });
  });

  test("marks the run that a change request started", () => {
    const revision = run({ originRunId: "run-1", attempt: 2 });

    const lines = show(detail({ status: "in_review" }), [revision], [], PLAIN);

    expect(lines.at(-1)).toContain("修正 · ");
  });

  test("says under its run that MCP closed the pull request", () => {
    const closed = run({ closeEntry: "mcp" });

    const lines = show(detail({ status: "canceled" }), [closed], [], PLAIN);

    expect(lines).toContain("    MCP から PR を閉じました。");
  });

  test("says under its run that MCP allowed the push of CI files", () => {
    const allowed = run({ pushAllowedEntry: "mcp" });

    const lines = show(detail({ status: "in_review" }), [allowed], [], PLAIN);

    expect(lines).toContain("    MCP からワークフローの変更を承認しました。");
  });

  test("says what MCP chose for a left open Issue of a done item", () => {
    const decided = detail({ status: "done", issueDecidedOverMcp: "keep" });

    const lines = show(decided, [], [], PLAIN);

    expect(lines.join("\n")).toContain(
      "MCP から元の Issue を開いたまま残すと決めました。",
    );
  });

  describe("the line of a run that also resolves the conflict", () => {
    const LINE =
      "    この回は既定のブランチの取り込みと、衝突があればその解消も含みます。";

    test("follows the row of the run", () => {
      const revision = run({
        originRunId: "run-1",
        attempt: 2,
        resolvesConflict: true,
      });

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(lines.at(-2)).toContain("修正 · ");
      expect(lines.at(-1)).toBe(LINE);
    });

    test("comes between the reason and the detail of a failure", () => {
      const revision = run({
        originRunId: "run-1",
        attempt: 2,
        resolvesConflict: true,
        result: "failed",
        failureKind: "conflict_unresolved",
        failureDetail: "src/total.ts",
      });

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      const at = lines.indexOf(LINE);
      expect(lines[at - 1]).toContain("衝突を解消できませんでした");
      expect(lines.slice(at + 1).join("\n")).toContain("src/total.ts");
    });

    test("is absent for a run that does not merge the default branch", () => {
      const revision = run({ originRunId: "run-1", attempt: 2 });

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(lines).not.toContain(LINE);
    });
  });

  test.each([
    ["request_answered", "回答"],
    ["request_declined", "見送り"],
  ] as const)(
    "marks a run that ended as %s with %s",
    (noCommitEnding, mark) => {
      const revision = run({
        originRunId: "run-1",
        attempt: 2,
        noCommitEnding,
      });

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(lines.at(-1)).toContain(`${mark} · `);
    },
  );

  test("does not mark a run that creates a pull request", () => {
    const lines = show(detail({ status: "in_review" }), [run()], [], PLAIN);

    expect(lines.at(-1)).not.toContain("修正");
  });

  test("says that the design ran out of the limit under the run", () => {
    const failed = run({
      result: "failed",
      phase: "designing",
      failureKind: "budget_exceeded",
    });

    const lines = show(detail({ status: "failed" }), [failed], [], PLAIN);

    expect(lines.join("\n")).toContain(
      "金額の上限が足りず、設計を書けませんでした",
    );
  });

  test("says where to change the limit that stopped the design", () => {
    const failed = run({
      result: "failed",
      phase: "designing",
      failureKind: "budget_exceeded",
      limitStop: { stage: "design", limit: "budget", owner: "stage" },
    });

    const lines = show(detail({ status: "failed" }), [failed], [], PLAIN);

    expect(lines.join("\n")).toContain(
      `設計の工程の金額の上限に達しました。${STAGE_LIMIT_PLACE_TEXT}`,
    );
  });

  test("colors a failed result in red and dims the secondary text", () => {
    const item = detail({ status: "failed" });
    const failed = run({ result: "failed", failureKind: "time_exceeded" });

    const lines = show(item, [failed], [], {
      ...PLAIN,
      style: createStyle(true),
    });

    expect(lines.at(-2)).toContain("\u001b[31m失敗\u001b[39m");
  });

  describe("a run that stopped for input", () => {
    const COLOR = { ...PLAIN, style: createStyle(true) };

    function stopped(state: "unanswered" | "queued" | "continued" | "closed") {
      return run({
        result: "failed",
        failureKind: "checks_failed",
        inputRequest: { id: "stop-1", state, hasAgentMessage: true },
      });
    }

    test.each(["unanswered", "queued", "continued", "closed"] as const)(
      "calls the run a stop whatever became of its %s request",
      (state) => {
        const lines = show(
          detail({ status: "awaiting_input" }),
          [stopped(state)],
          [],
          PLAIN,
        );

        expect(lines.at(-2)).toBe(
          "  1回目  中断  実装 · 12月4日 9:10 · 30分 · $1.23",
        );
      },
    );

    test("keeps the failure of a failed run that did not stop", () => {
      const failed = run({ result: "failed", failureKind: "agent_error" });
      const lines = show(detail({ status: "failed" }), [failed], [], PLAIN);

      expect(lines.at(-2)).toContain("1回目  失敗");
    });

    test("does not paint a stop in red", () => {
      const lines = show(
        detail({ status: "awaiting_input" }),
        [stopped("unanswered")],
        [],
        COLOR,
      );

      expect(lines.at(-2)).not.toContain("\u001b[31m");
    });

    test("does not paint a stop with a closed request in red", () => {
      const lines = show(
        detail({ status: "failed" }),
        [stopped("closed")],
        [],
        COLOR,
      );

      expect(lines.at(-2)).toContain("\u001b[1m中断\u001b[22m");
    });

    test("paints a stop in bold like the awaiting-input heading", () => {
      const lines = show(
        detail({ status: "awaiting_input" }),
        [stopped("unanswered")],
        [],
        COLOR,
      );

      expect(lines.at(-2)).toContain("\u001b[1m中断\u001b[22m");
    });
  });

  describe("a change request that holds GitHub comments", () => {
    const REQUESTED_AT = "2026-12-07T03:00:00.000Z";
    type Place = NonNullable<
      NonNullable<WorkItemDetail["changeRequest"]>["entries"][number]["github"]
    >;
    const ORIGIN: Place = { location: "src/a.ts:12", outdated: false };

    type Finding = {
      location: string | null;
      label: "must" | "imo" | "nits" | "q";
      title: string;
    };

    function waiting(
      entries: readonly {
        kind?:
          | "screen"
          | "review_comment"
          | "review"
          | "issue_comment"
          | "review_finding"
          | "auto_conflict";
        body: string;
        github?: Place | null;
        finding?: Finding;
      }[],
      cause: ChangeRequestStop["cause"] | null = null,
    ) {
      return detail({
        status: "in_review",
        changeRequest: {
          entries: entries.map((entry, index) => ({
            id: `e-${index + 1}`,
            kind: entry.kind ?? "review_comment",
            github: entry.github === undefined ? ORIGIN : entry.github,
            finding:
              entry.finding === undefined
                ? null
                : { ...entry.finding, status: null },
            body: entry.body,
            reply: null,
          })),
          requestedAt: REQUESTED_AT,
          willStart: cause === null,
          wait: cause === null ? null : { cause, actor: "factory" },
          ...REQUEST_ANSWERS,
        },
      });
    }

    function requestOf(lines: readonly string[]) {
      return lines.slice(
        lines.indexOf("修正依頼"),
        lines.indexOf("実行 1") - 1,
      );
    }

    test("shows the source and the place outside the line of the text", () => {
      const lines = show(
        waiting([{ body: "名前を直す。" }]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toEqual([
        "修正依頼",
        "  順番待ち · 12月7日 12:00に依頼",
        "  GitHub · src/a.ts:12",
        "  │ 名前を直す。",
        "  GitHub のコメントを含みます。取り消した依頼のコメントは受け取りません。",
      ]);
    });

    test("shows the range of a comment on several lines", () => {
      const lines = show(
        waiting([
          { body: "ここ", github: { ...ORIGIN, location: "src/a.ts:9-12" } },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toContain("  GitHub · src/a.ts:9-12");
    });

    test("tells that the diff changed after the comment", () => {
      const lines = show(
        waiting([
          {
            body: "ここ",
            github: { location: "src/a.ts:10", outdated: true },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toContain(
        "  GitHub · src/a.ts:10 · 差分は変わっています",
      );
    });

    test("shows only the source of a comment on the conversation", () => {
      const lines = show(
        waiting([
          {
            kind: "issue_comment",
            body: "全体の話",
            github: { ...ORIGIN, location: null },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toContain("  GitHub");
    });

    test("shows the source and the place of a finding of a review", () => {
      const lines = show(
        waiting([
          {
            kind: "review_finding",
            body: "二度目の読みが古い値を見る。",
            github: null,
            finding: {
              location: "src/a.ts:12",
              label: "imo",
              title: "二度読む",
            },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toEqual([
        "修正依頼",
        "  順番待ち · 12月7日 12:00に依頼",
        "  レビューの指摘 · src/a.ts:12",
        "  │ 二度読む",
      ]);
    });

    test("shows the whole pull request for a finding that has no file", () => {
      const lines = show(
        waiting([
          {
            kind: "review_finding",
            body: "テストがない。",
            github: null,
            finding: { location: null, label: "nits", title: "テスト" },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toContain("  レビューの指摘 · PR 全体");
    });

    test("does not show the body of a finding", () => {
      const lines = show(
        waiting([
          {
            kind: "review_finding",
            body: "```suggestion\nconst a = 1;\n```",
            github: null,
            finding: { location: "src/a.ts:1", label: "imo", title: "T" },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("suggestion");
    });

    const FINDING = {
      kind: "review_finding",
      body: "b",
      github: null,
      finding: { location: null, label: "nits", title: "T" },
    } as const;
    const TYPED = { kind: "screen", body: "b", github: null } as const;
    const COMMENT = {
      kind: "issue_comment",
      body: "b",
      github: null,
    } as const;

    test.each<
      [
        ChangeRequestStop["cause"],
        typeof FINDING | typeof TYPED | typeof COMMENT,
        string,
      ]
    >([
      [
        "finding_off",
        FINDING,
        "設定の「指摘の自動修正」が無効のためまだ始めません。有効にすると始めます",
      ],
      [
        "finding_review_off",
        FINDING,
        "設定の「PR のレビュー」が無効のためまだ始めません。有効にすると始めます",
      ],
      [
        "finding_label_gone",
        FINDING,
        "レビューのラベルが今も付いているか確認できないためまだ始めません。ラベルを付け直すと、もう一度確認して始めます",
      ],
      [
        "finding_label_unverified",
        FINDING,
        "レビューのラベルを確認しています。確認が終わると修正を始めます",
      ],
      [
        "usage_threshold",
        FINDING,
        "使用率が新しく着手しない値に達しているためまだ始めません。下がると始めます",
      ],
      [
        "usage_threshold",
        COMMENT,
        "使用率が新しく着手しない値に達しているためまだ始めません。下がると始めます",
      ],
      [
        "usage_limited",
        COMMENT,
        "利用の上限に達しているためまだ始めません。解除されると始めます",
      ],
      [
        "auto_run_off",
        COMMENT,
        "自動進行が無効のためまだ始めません。自動進行を有効にするか、画面から修正依頼か質問を追加すると始めます",
      ],
      [
        "repository_unavailable",
        TYPED,
        "リポジトリを使えないためまだ始めません。使えるようになると始めます",
      ],
      ["held", TYPED, "更新の準備のためまだ始めません。終わると始めます"],
      [
        "update_pending",
        TYPED,
        "新しいバージョンへの更新を待っているためまだ始めません。更新が終わると始めます",
      ],
      [
        "repository_busy",
        TYPED,
        "同じリポジトリの作業が終わるのを待っています。終わると修正を始めます",
      ],
    ])("says why the request does not start: %s", (cause, entry, text) => {
      const lines = show(waiting([entry], cause), [run()], [], PLAIN);

      expect(requestOf(lines)[2]).toBe(`  ${text}`);
    });

    // `wait` の欄を持たない古いサーバーの応答。
    test("says no reason for the answer of a server without the reason", () => {
      const old = waiting([COMMENT], "auto_run_off");
      if (old.changeRequest !== null) {
        Reflect.deleteProperty(old.changeRequest, "wait");
      }

      expect(requestOf(show(old, [run()], [], PLAIN))).toEqual([
        "修正依頼",
        "  順番待ち · 12月7日 12:00に依頼",
        "  │ b",
      ]);
    });

    test("says that the resolution of the conflict does not start when the factory queued it", () => {
      const lines = show(
        waiting(
          [{ kind: "auto_conflict", body: "b", github: null }],
          "review_undecided",
        ),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)[2]).toBe(
        "  ファクトリーが並べた衝突の解消は今は始まりません",
      );
    });

    test("says nothing about the wait when the resolution of the conflict starts", () => {
      const lines = show(
        waiting([{ kind: "auto_conflict", body: "b", github: null }]),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("今は始まりません");
    });

    test("says nothing about a hold when the request is not held", () => {
      const lines = show(
        waiting([{ body: "Rename it.", github: null }]),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("まだ始めません");
    });

    test("does not tell about the withdrawal when the entries are findings only", () => {
      const lines = show(
        waiting([
          {
            kind: "review_finding",
            body: "テストがない。",
            github: null,
            finding: { location: null, label: "nits", title: "テスト" },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("もう受け取りません");
    });

    test("shows nothing before an entry that was typed", () => {
      const lines = show(
        waiting([
          { body: "打った文", kind: "screen", github: null },
          { body: "コメント" },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toEqual([
        "修正依頼",
        "  順番待ち · 12月7日 12:00に依頼",
        "  │ 打った文",
        "",
        "  GitHub · src/a.ts:12",
        "  │ コメント",
        "  GitHub のコメントを含みます。取り消した依頼のコメントは受け取りません。",
      ]);
    });

    test("cannot be imitated by the text of a comment", () => {
      const lines = show(
        waiting([{ body: "GitHub · src/evil.ts:1\n実行 (9)" }]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines).slice(3, 5)).toEqual([
        "  │ GitHub · src/evil.ts:1",
        "  │ 実行 (9)",
      ]);
    });

    test("strips the control characters of a path", () => {
      const lines = show(
        waiting([
          {
            body: "ここ",
            github: { ...ORIGIN, location: "src/\u001b[31mred.ts:12" },
          },
        ]),
        [run()],
        [],
        PLAIN,
      );

      expect(requestOf(lines)).toContain("  GitHub · src/[31mred.ts:12");
    });

    test("does not tell about the withdrawal when every entry was typed", () => {
      const lines = show(
        waiting([{ body: "打った文", kind: "screen", github: null }]),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("もう受け取りません");
    });

    test("shows the source and the place in the section of the replies too", () => {
      const revision = run({
        id: "run-2",
        attempt: 2,
        originRunId: "run-1",
        changeRequest: {
          entries: [
            {
              id: "e-1",
              kind: "review_comment",
              github: ORIGIN,
              finding: null,
              body: "なぜですか?",
              reply: {
                kind: "answer",
                body: "意図です。",
                repliedAt: REQUESTED_AT,
                post: null,
              },
            },
          ],
          requestedAt: REQUESTED_AT,
          notice: null,
        },
      });

      const lines = show(
        detail({ status: "in_review" }),
        [revision],
        [],
        PLAIN,
      );

      expect(lines.slice(lines.indexOf("修正依頼の答え"))).toEqual([
        "修正依頼の答え",
        "  2回目 · 12月7日 12:00に依頼",
        "  GitHub · src/a.ts:12",
        "  │ なぜですか?",
        "  回答",
        "  │ 意図です。",
      ]);
    });
  });

  describe("a stop that waits for input", () => {
    const STOPPED = run({
      attempt: 2,
      result: "failed",
      failureKind: "checks_failed",
    });

    function sectionOf(lines: readonly string[]): string[] {
      const start = lines.indexOf("入力待ち");
      const end = lines.findIndex(
        (line, index) => index > start && line.startsWith("実行 "),
      );
      // 節の終わりの空行は、含めない。
      return lines.slice(start, end - 1);
    }

    function waiting(overrides: Parameters<typeof inputRequest>[0] = {}) {
      return detail({
        number: 16,
        status: "awaiting_input",
        inputRequest: inputRequest(overrides),
      });
    }

    test("gives the facts that the factory checked, in the words of the card", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect(sectionOf(lines).slice(0, 7)).toEqual([
        "入力待ち",
        "  止まった理由      検証が通りませんでした",
        "  通らなかった検証  lint",
        "  直した回数        2回（上限2回）",
        "  動いていた時間    12分",
        "  費用              $0.76（上限 $10.00）",
        "  変えたファイル    3件（+120 −14）",
      ]);
    });

    test("lists the paths of the changed files under the row, up to the limit", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect(sectionOf(lines).slice(7, 10)).toEqual([
        "                    src/a.ts",
        "                    src/b.ts",
        "                    ほか1件",
      ]);
    });

    test("gives the last message of the agent as written by the agent", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect(sectionOf(lines)).toContain("  エージェントが最後に書いた文");
    });

    test("tells that the factory did not check the message", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect(sectionOf(lines)).toContain(
        "  （エージェントが書いたもので、内容は未確認です。）",
      );
    });

    test("shows the message with a border on each line", () => {
      const lines = show(
        waiting({ agentMessage: "一つ目の案か、\n二つ目の案か。" }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain("  │ 二つ目の案か。");
    });

    test("tells that the earlier part of a long message was left out", () => {
      const lines = show(
        waiting({ agentMessageTruncated: true }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain("  長いため前の部分を省いています。");
    });

    test("tells that no message is left", () => {
      const lines = show(waiting({ agentMessage: null }), [STOPPED], [], PLAIN);

      expect(sectionOf(lines)).toContain(
        "  エージェントの最後の文は残っていません。",
      );
    });

    test("tells the command to continue while nobody answered", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect(sectionOf(lines)).toContain("  続けるには: afktory continue 16");
    });

    test("says what continuing does, in lines of one sentence", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect(sectionOf(lines)).toEqual(
        expect.arrayContaining([
          "  新しいセッションで今のブランチの続きから始めます。",
          "  時間と金額と直しの回数は数え直します。",
        ]),
      );
    });

    test("tells the command to complete without a change for a stop that left the work untouched", () => {
      const lines = show(waiting({ completable: true }), [STOPPED], [], PLAIN);

      expect(sectionOf(lines)).toContain(
        "  変更不要で完了にするには: afktory complete-no-change 16",
      );
    });

    test("tells that the Issue is closed too, and how to keep it open, for an item from an Issue", () => {
      const lines = show(
        detail({
          number: 16,
          status: "awaiting_input",
          inputRequest: inputRequest({ completable: true }),
          issue: {
            repository: "acme/blog",
            number: 12,
            url: "https://github.com/acme/blog/issues/12",
            changes: null,
          },
        }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain(
        "  元の Issue も閉じます。閉じないときは: afktory complete-no-change 16 --keep-issue",
      );
    });

    test("does not mention the Issue for an item that is not from an Issue", () => {
      const lines = show(waiting({ completable: true }), [STOPPED], [], PLAIN);

      expect(sectionOf(lines).join("\n")).not.toContain("--keep-issue");
    });

    test("does not tell the command to complete without a change for a stop that left a change", () => {
      const lines = show(waiting({ completable: false }), [STOPPED], [], PLAIN);

      expect(sectionOf(lines).join("\n")).not.toContain("complete-no-change");
    });

    test("shows the note and says that the run starts when a slot is free after the answer", () => {
      const lines = show(
        waiting({
          state: "queued",
          note: "2つ目にする",
          answeredAt: "2026-12-04T00:50:00.000Z",
        }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(-4)).toEqual([
        "  補足",
        "  │ 2つ目にする",
        "",
        "  実行の枠が空いたら続きを始めます。",
      ]);
    });

    test("tells that the note was sent over MCP", () => {
      const lines = show(
        waiting({
          state: "queued",
          note: "2つ目にする",
          answeredAt: "2026-12-04T00:50:00.000Z",
          answeredEntry: "mcp",
        }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain("  補足（MCP から）");
    });

    test("says why the factory does not go on yet, in the text of the band", () => {
      const item = {
        ...waiting({ state: "queued", answeredAt: "2026-12-04T00:50:00.000Z" }),
        continuationWait: "update_pending" as const,
      };
      const text =
        "新しいバージョンへの更新を待っているため続きはまだ始めません。更新が終わると始めます";

      const lines = show(item, [STOPPED], [], PLAIN);

      expect(stallBandTextOf(bandFactsOf(item, undefined), 0)).toBe(text);
      expect(lines.map((line) => line.trim())).toContain(text);
      expect(sectionOf(lines).at(-1)).toBe(`  ${text}。`);
    });

    test.each([null, "update_pending"] as const)(
      "does not say when it goes on while the repository cannot be used (%s)",
      (continuationWait) => {
        const lines = show(
          {
            ...waiting({
              state: "queued",
              answeredAt: "2026-12-04T00:50:00.000Z",
            }),
            startBlocker: "no_push" as const,
            continuationWait,
          },
          [STOPPED],
          [],
          PLAIN,
        );

        expect(sectionOf(lines).at(-1)).toBe(
          "  リポジトリを使えないため続きはまだ始めません。",
        );
      },
    );

    test("says that it continues without a note after an answer without a note", () => {
      const lines = show(
        waiting({ state: "queued", answeredAt: "2026-12-04T00:50:00.000Z" }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(-2)).toEqual([
        "  補足なしで続けます。",
        "  実行の枠が空いたら続きを始めます。",
      ]);
    });

    test("says that the facts could not be read", () => {
      const lines = show(
        waiting({ facts: null, factsUnreadable: true }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines).slice(0, 3)).toEqual([
        "入力待ち",
        "  止まった理由  検証が通りませんでした",
        "  記録          読めませんでした",
      ]);
    });

    test("gives the flags with the reason and the paths", () => {
      const lines = show(
        waiting({
          facts: {
            ...INPUT_FACTS,
            reviewFlags: [
              { reason: "依存の定義を変えた", paths: ["package.json"] },
            ],
          },
        }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain(
        "                    - 依存の定義を変えた: package.json",
      );
    });

    test("gives the number of the flag's paths that were left out after its paths", () => {
      const lines = show(
        waiting({
          facts: {
            ...INPUT_FACTS,
            reviewFlags: [
              {
                reason: "依存の定義を変えた",
                paths: ["package.json"],
                omitted: 3,
              },
            ],
          },
        }),
        [STOPPED],
        [],
        PLAIN,
      );

      expect(sectionOf(lines)).toContain(
        "                    - 依存の定義を変えた: package.json、ほか3件",
      );
    });

    test("puts the section of the stop after the description and before the runs", () => {
      const lines = show(waiting(), [STOPPED], [], PLAIN);

      expect([
        lines.indexOf("説明") < lines.indexOf("入力待ち"),
        lines.indexOf("入力待ち") <
          lines.findIndex((line) => line.startsWith("実行 ")),
      ]).toEqual([true, true]);
    });

    test("gives no section to an item that does not wait for input", () => {
      const lines = show(detail({ status: "failed" }), [STOPPED], [], PLAIN);

      expect(lines).not.toContain("入力待ち");
    });
  });

  describe("a pull request with points that a person decides", () => {
    test("tells how many there are and to decide before the merge", () => {
      const lines = show(
        detail({ status: "in_review", openPointCount: 2 }),
        [run()],
        [],
        PLAIN,
      );
      const at = lines.indexOf("PR のマージの前に決めることが2つあります");

      expect(lines[at + 1]).toBe(
        "  PR で読み、答えを決めてからマージしてください。",
      );
    });

    test("tells nothing without a point", () => {
      const lines = show(detail({ status: "in_review" }), [run()], [], PLAIN);

      expect(lines.join("\n")).not.toContain("マージの前に決めること");
    });
  });

  describe("a pull request whose CI failed", () => {
    test("tells the cause, what to do, and the failures of the earlier heads", () => {
      const lines = show(
        detail({
          status: "in_review",
          ciRepairs: [
            {
              headSha: "abcdef0".padEnd(40, "0"),
              state: "gave_up",
              cause: "undecided",
              reason: "cause_undecided",
              rerun: false,
            },
            {
              headSha: "1111111".padEnd(40, "0"),
              state: "superseded",
              cause: null,
              reason: null,
              rerun: false,
            },
          ],
        }),
        [run()],
        [],
        PLAIN,
      );
      const start = lines.indexOf("PR の CI が失敗しています");

      expect(start).toBeGreaterThan(-1);
      expect(lines[start + 1]).toStartWith("  先頭のコミットは abcdef0 です。");
      expect(lines[start + 2]).toStartWith("  1111111 ");
      expect(lines[start + 3]).toBe("");
    });
  });

  describe("a pull request that conflicts with the default branch", () => {
    test("titles the conflict", () => {
      const lines = show(
        detail({ status: "in_review", pullRequestConflicting: true }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines).toContain("PR が既定のブランチと衝突しています");
    });

    test("tells the command that asks for the resolution", () => {
      const lines = show(
        detail({
          number: 16,
          status: "in_review",
          pullRequestConflicting: true,
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  このままではマージできません。「afktory resolve-conflict 16」を実行するとファクトリーが既定のブランチを取り込み、衝突を解消して PR に push します。GitHub かローカルで解消して push することもできます。",
      );
    });

    test("shows the conflict with the command while the resolution that the factory queued does not start", () => {
      const lines = show(
        detail({
          status: "in_review",
          pullRequestConflicting: true,
          changeRequest: {
            entries: [
              {
                id: "e-1",
                kind: "auto_conflict",
                github: null,
                finding: null,
                body: "PR と既定のブランチの衝突を解消してください。",
                reply: null,
              },
            ],
            requestedAt: "2026-12-07T03:00:00.000Z",
            willStart: false,
            wait: null,
            ...REQUEST_ANSWERS,
          },
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "「afktory resolve-conflict 1」を実行すると実行の枠が空いたときに始めます。",
      );
    });

    test("tells what has to end before the resolution starts after the command", () => {
      const lines = show(
        detail({
          status: "in_review",
          pullRequestConflicting: true,
          changeRequest: {
            entries: [
              {
                id: "e-1",
                kind: "auto_conflict",
                github: null,
                finding: null,
                body: "PR と既定のブランチの衝突を解消してください。",
                reply: null,
              },
            ],
            requestedAt: "2026-12-07T03:00:00.000Z",
            willStart: false,
            wait: { cause: "usage_limited", actor: "factory" },
            ...REQUEST_ANSWERS,
            askedWait: { cause: "usage_limited", actor: "factory" },
          },
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "「afktory resolve-conflict 1」を実行すると利用の上限が解除されたときに始めます。",
      );
    });

    test("says nothing about the conflict while the resolution is asked for", () => {
      const lines = show(
        detail({
          status: "in_review",
          pullRequestConflicting: true,
          changeRequest: {
            entries: [
              {
                id: "e-1",
                kind: "conflict",
                github: null,
                finding: null,
                body: "PR と既定のブランチの衝突を解消してください。",
                reply: null,
              },
            ],
            requestedAt: "2026-12-07T03:00:00.000Z",
            willStart: true,
            wait: null,
            ...REQUEST_ANSWERS,
          },
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines).not.toContain("PR が既定のブランチと衝突しています");
    });

    test("tells the person to solve it by hand after the factory refused the conflict", () => {
      const lines = show(
        detail({ status: "in_review", pullRequestConflicting: true }),
        [
          run({
            originRunId: "0192ce07-1111-7000-8000-000000000009",
            result: "failed",
            failureKind: "conflict_unsupported",
          }),
        ],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  ファクトリーでは解消できない種類の衝突です。GitHub かローカルで衝突を解消して PR のブランチに push してください。",
      );
    });

    test("tells an item of the setup to solve the conflict by hand", () => {
      const lines = show(
        detail({
          kind: "setup",
          status: "in_review",
          pullRequestConflicting: true,
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines).toContain(
        "  このままではマージできません。GitHub かローカルで衝突を解消して PR のブランチに push してください。解消すると、次に PR を確認したときにこの知らせが消えます。",
      );
    });

    test("says nothing while the pull request does not conflict", () => {
      const lines = show(
        detail({ status: "in_review", pullRequestConflicting: false }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("衝突");
    });

    test("says nothing for a reported investigation that carries a conflict mark", () => {
      const lines = show(
        detail({
          kind: "investigation",
          status: "reported",
          pullRequestConflicting: true,
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("衝突");
    });

    test("says nothing for an item that is not in review", () => {
      const lines = show(
        detail({ status: "running", pullRequestConflicting: true }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).not.toContain("衝突");
    });
  });

  describe("the receipt of GitHub comments", () => {
    test.each(["paused_head", "paused_overflow"] as const)(
      "tells that the receipt stopped, and why (%s)",
      (commentIntake) => {
        const lines = show(
          detail({ status: "in_review", commentIntake }),
          [run()],
          [],
          PLAIN,
        );

        expect(lines).toContain("GitHub のコメントの受け取りを止めています");
      },
    );

    test("tells that runs without a request of a person stopped the receipt and the automatic resolution", () => {
      const lines = show(
        detail({ status: "in_review", commentIntake: "paused_limit" }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines).toContain("人の依頼を挟まない実行が続いたため止めています");
    });

    test("tells how to resume after the limit", () => {
      const lines = show(
        detail({ status: "in_review", commentIntake: "paused_limit" }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain("修正依頼か質問を出すと再開します。");
    });

    test("tells how to resume after a push of someone else", () => {
      const lines = show(
        detail({ status: "in_review", commentIntake: "paused_head" }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "ファクトリーが次に push すると再開します。",
      );
    });

    test("tells the time to resume while it waits for the limit of GitHub", () => {
      const lines = show(
        detail({
          status: "in_review",
          commentIntake: "active",
          commentIntakeResumesAt: "2026-12-07T03:45:00.000Z",
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines.join("\n")).toContain(
        "12:45 より後に受け取りを再開します。",
      );
    });

    test("tells that it waits, not that it stopped, for the limit of GitHub", () => {
      const lines = show(
        detail({
          status: "in_review",
          commentIntake: "active",
          commentIntakeResumesAt: "2026-12-07T03:45:00.000Z",
        }),
        [run()],
        [],
        PLAIN,
      );

      expect(lines).toContain("GitHub のコメントの受け取りを待っています");
    });

    test.each(["active", null] as const)(
      "says nothing when it is %s",
      (commentIntake) => {
        const lines = show(
          detail({ status: "in_review", commentIntake }),
          [run()],
          [],
          PLAIN,
        );

        expect(lines.join("\n")).not.toContain("受け取り");
      },
    );
  });
});

describe("the next step of an item", () => {
  const REVIEWED = detail({
    status: "in_review",
    review: {
      id: "0192ce07-0000-7000-8000-000000000030",
      number: 30,
      status: "reported",
      findingCount: 0,
      rereviewPending: false,
      findingFixWait: null,
    },
    changeRequest: {
      entries: [
        {
          id: "e-1",
          kind: "screen",
          github: null,
          finding: null,
          body: "名前を直す。",
          reply: null,
        },
      ],
      requestedAt: "2026-12-07T03:00:00.000Z",
      willStart: true,
      wait: null,
      ...REQUEST_ANSWERS,
      outlook: { ...REQUEST_ANSWERS.outlook, reviewMayFollow: false },
    },
  });

  test("puts what happens next under the title", () => {
    const lines = show(REVIEWED, [run({ prNumber: 12 })], [], PLAIN);

    expect(lines.slice(0, 5)).toEqual([
      "AFK-1  タスク 1",
      "",
      `次に  修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}`,
      "",
      "  種別      機能",
    ]);
  });

  test("lines up the folded lines with the head of the sentence", () => {
    const lines = show(REVIEWED, [run({ prNumber: 12 })], [], {
      ...PLAIN,
      style: createStyle(false, true),
      width: 40,
    });
    const next = lines.slice(2, lines.indexOf("", 2));

    expect(next.length).toBeGreaterThan(1);
    expect(next[0]?.startsWith("次に  ")).toBe(true);
    expect(next.slice(1).every((line) => line.startsWith("      "))).toBe(true);
    expect(next.map((line) => line.trim()).join("")).toBe(
      `次に  修正を始めます。${NO_REREVIEW_AFTER_FIX_TEXT}`,
    );
  });

  // 欄を持たない古いサーバーの応答。推し量らず、行を出さない。
  test("shows the item of an old server that does not answer what happens next", () => {
    const old = structuredClone(REVIEWED);
    Reflect.deleteProperty(old, "runningFix");
    if (old.changeRequest !== null) {
      Reflect.deleteProperty(old.changeRequest, "outlook");
      Reflect.deleteProperty(old.changeRequest, "askedWait");
    }

    const lines = show(old, [run({ prNumber: 12 })], [], PLAIN);

    expect(lines[2]).toBe("  種別      機能");
  });

  test("tells the origin item to ask for the fix when the review did not finish", () => {
    const lines = show(
      detail({
        kind: "review",
        status: "reported",
        originItem: {
          id: "0192ce07-0000-7000-8000-000000000018",
          number: 18,
          title: "元の題",
        },
      }),
      [run({ handoff: { outcome: "incomplete_report", findingCount: 2 } })],
      [],
      PLAIN,
    );

    expect(lines[2]).toBe(`次に  ${incompleteReportText(18)}`);
  });

  test("puts no line when no rule applies", () => {
    const lines = show(detail({ status: "in_review" }), [run()], [], PLAIN);

    expect(lines[2]).toBe("  種別      機能");
  });
});

describe("renderDetail on a terminal", () => {
  const TTY: RenderEnv = {
    ...PLAIN,
    style: createStyle(false, true),
    width: 100,
  };
  const COLOR: RenderEnv = { ...TTY, style: createStyle(true) };

  // 実行の表の行。見出し(`実行 N`)の次から、次の節の前の空行の手前まで。
  function runRowsOf(lines: readonly string[]): string[] {
    const start = lines.findIndex((line) =>
      Bun.stripANSI(line).startsWith("実行 "),
    );
    const rest = lines.slice(start + 1);
    const end = rest.indexOf("");
    return end === -1 ? rest : rest.slice(0, end);
  }

  // 状態の行。見出しと値の間の空白は、ほかの行の見出しの幅で決まるので、空白をそろえて比べる。
  const statusLineOf = (lines: readonly string[]) =>
    (lines.find((line) => line.includes("状態")) ?? "").replaceAll(
      /\s+/gu,
      " ",
    );

  describe("the status", () => {
    test.each([
      ["done", "✓ 完了"],
      ["canceled", "- 中止"],
      ["running", "› 進行中"],
      ["in_review", "! 確認待ち"],
      ["failed", "✗ 失敗"],
      ["todo", "- 着手待ち"],
    ] as const)(
      "puts the mark of the list before the status (%s)",
      (status, text) => {
        const lines = show(detail({ status }), [], [], TTY);

        expect(statusLineOf(lines)).toBe(` 状態 ${text}`);
      },
    );

    test("puts no mark when the output is not a terminal", () => {
      const lines = show(detail({ status: "done" }), [], [], PLAIN);

      expect(statusLineOf(lines)).toBe(" 状態 完了");
    });

    test("colors only the mark", () => {
      const lines = show(detail({ status: "done" }), [], [], COLOR);

      expect(
        lines.some((line) => line.endsWith("\u001b[32m✓\u001b[39m 完了")),
      ).toBe(true);
    });

    test("does not call a review that waits for a fix an item that waits for a person", () => {
      const lines = show(
        detail({
          status: "reported",
          kind: "review",
          findingFixWait: "fix_running",
        }),
        [],
        [],
        TTY,
      );

      expect(statusLineOf(lines)).toBe(" 状態 › 確認待ち");
    });
  });

  test("dims the URL of the screen", () => {
    const lines = show(detail(), [], [], COLOR);

    expect(
      lines.some((line) => line.includes("\u001b[2mhttp://127.0.0.1:23500/")),
    ).toBe(true);
  });

  test("wraps a long title under the title", () => {
    const lines = show(detail({ number: 16, title: "あ".repeat(60) }), [], [], {
      ...TTY,
      width: 40,
    });

    expect(lines.slice(0, 3)).toEqual([
      `AFK-16  ${"あ".repeat(16)}`,
      `        ${"あ".repeat(16)}`,
      `        ${"あ".repeat(16)}`,
    ]);
  });

  test("keeps a long title on one line when the output is not a terminal", () => {
    const lines = show(
      detail({ number: 16, title: "あ".repeat(60) }),
      [],
      [],
      PLAIN,
    );

    expect(lines[0]).toBe(`AFK-16  ${"あ".repeat(60)}`);
  });

  describe("the mark at the head of a run", () => {
    test.each([
      ["succeeded", "✓"],
      ["failed", "✗"],
      ["running", "›"],
      ["paused", "-"],
      ["canceled", "-"],
    ] as const)("is the mark of a run that is %s", (result, mark) => {
      const lines = show(detail(), [run({ result })], [], TTY);

      expect(runRowsOf(lines)[0]?.startsWith(`  ${mark} `)).toBe(true);
    });

    test("is the mark of a stop that waits for an answer", () => {
      const stop = run({
        result: "failed",
        failureKind: "checks_failed",
        inputRequest: {
          id: "stop-1",
          state: "unanswered",
          hasAgentMessage: true,
        },
      });

      const lines = show(detail({ status: "awaiting_input" }), [stop], [], TTY);

      expect(runRowsOf(lines)[0]?.startsWith("  ! 1回目")).toBe(true);
    });

    test("is the mark of a stop that was answered", () => {
      const stop = run({
        result: "failed",
        failureKind: "checks_failed",
        inputRequest: { id: "stop-1", state: "queued", hasAgentMessage: true },
      });

      const lines = show(detail({ status: "running" }), [stop], [], TTY);

      expect(runRowsOf(lines)[0]?.startsWith("  - 1回目")).toBe(true);
    });

    test("is the mark of a run that waits at the gate", () => {
      const gate = run({
        result: "paused",
        phase: "defining_requirements",
        pauseReason: "requirements_review",
        requirements: REQUIREMENTS_SAMPLE,
      });

      const lines = show(detail({ status: "paused" }), [gate], [], TTY);

      expect(runRowsOf(lines)[0]?.startsWith("  ! 1回目")).toBe(true);
    });

    test("is not on a run when the output is not a terminal", () => {
      const lines = show(detail(), [run({ result: "succeeded" })], [], PLAIN);

      expect(runRowsOf(lines)[0]?.startsWith("  1回目")).toBe(true);
    });

    test("is colored by what it means", () => {
      const lines = show(detail(), [run({ result: "failed" })], [], COLOR);

      expect(runRowsOf(lines)[0]).toContain("\u001b[31m✗\u001b[39m");
    });
  });

  test("writes the count of the runs after the heading like the list", () => {
    const lines = show(detail(), [run()], [], PLAIN);

    expect(lines).toContain("実行 1");
  });

  test("wraps the details of a run under themselves", () => {
    const lines = show(detail(), [run({ result: "succeeded" })], [], {
      ...TTY,
      width: 44,
    });

    expect(runRowsOf(lines).length).toBeGreaterThan(1);
  });

  test("breaks the details of a run at the dots, and never inside an entry", () => {
    const lines = show(
      detail(),
      [
        run({
          result: "succeeded",
          prNumber: 12,
          claudeCodeVersions: ["2.1.352"],
        }),
      ],
      [],
      { ...TTY, width: 44 },
    );

    expect(runRowsOf(lines)).toEqual([
      "  ✓ 1回目  成功  実装 · 12月4日 9:10 · 30分",
      "                 $1.23 · PR #12",
      "                 Claude Code 2.1.352",
    ]);
  });

  test("does not cut the note of a run", () => {
    const failed = run({ result: "failed", failureKind: "checks_failed" });

    const lines = show(detail(), [failed], [], { ...TTY, width: 24 });

    expect(runRowsOf(lines).join("").replaceAll(" ", "")).toContain(
      "検証が通りませんでした",
    );
  });

  test("wraps the sentences of a section under the text", () => {
    const item = detail({
      status: "awaiting_input",
      inputRequest: inputRequest(),
    });

    const lines = show(item, [run()], [], { ...TTY, width: 40 });

    expect(
      lines
        .filter((line) => !line.includes("://"))
        .every((line) => displayWidth(line, { ambiguousWide: true }) <= 40),
    ).toBe(true);
  });
});

describe("the source Issue that is left after the merge", () => {
  const HEADING = "マージの後に残った元の Issue";

  // 節の行。見出しの次から、次の空行の手前まで。
  function sectionOf(
    overrides: Partial<IssueLeftover> = {},
    { showReview = true, issue = true } = {},
  ): readonly string[] {
    const item = detail({
      number: 16,
      status: "done",
      issue: issue
        ? {
            repository: "acme/web",
            number: 7,
            url: "https://github.com/acme/web/issues/7",
            changes: null,
          }
        : null,
      issueLeftover: { ...leftoverIssue().issueLeftover, ...overrides },
    });
    const lines = renderDetail(
      toSafe(item),
      [],
      [],
      PLAIN,
      "http://127.0.0.1:23500/items/x",
      showReview,
    );
    const start = lines.indexOf(HEADING) + 1;
    return lines.slice(start, lines.indexOf("", start));
  }

  test("shows the state, the Issue and the parts with who left them out", () => {
    expect(sectionOf()).toMatchInlineSnapshot(`
      [
        "  PR をマージした後も、元の Issue が開いたままです。",
        "  acme/web#7 https://github.com/acme/web/issues/7",
        "  PR に入れなかった部分: 2件",
        "  │ - MARK-part",
        "  │   - 理由: MARK-reason",
        "  │   - エージェントの判断で対応しなかった",
        "  │ - MARK-second",
        "  │   - 承認した要件で外した",
        "  閉じるなら: afktory close-issue 16",
        "  開いたまま残し、今後知らせないなら: afktory keep-issue 16",
      ]
    `);
  });

  test("offers no command while the Issue is being closed", () => {
    expect(
      sectionOf({ state: "closing", closable: false }).join("\n"),
    ).not.toContain("afktory");
  });

  test("offers only to keep an Issue that the factory does not close", () => {
    expect(
      sectionOf({ closable: false })
        .slice(-2)
        .map((line) => line.trim()),
    ).toEqual([
      "PR と違うリポジトリの Issue なので、閉じるなら GitHub で閉じてください",
      "開いたまま残し、今後知らせないなら: afktory keep-issue 16",
    ]);
  });

  test.each([
    ["unreadable", "元の Issue の状態を、今は確認できません。"],
    ["closing", "元の Issue をこれから閉じます。"],
    ["close_failed", "元の Issue は閉じられませんでした。"],
  ] as const)("tells the state %s", (state, text) => {
    expect(sectionOf({ state })[0]?.trim()).toBe(text);
  });

  test("tells that nothing was left out", () => {
    expect(
      sectionOf({ omissions: { kind: "listed", parts: [] } })
        .at(-3)
        ?.trim(),
    ).toBe("PR に入れなかった部分: なし");
  });

  test("shows the pull request when the parts are unknown", () => {
    expect(
      sectionOf({ omissions: { kind: "unknown" } })
        .slice(-4, -2)
        .map((line) => line.trim()),
    ).toEqual([
      "PR に入れなかった部分: 確認できません",
      "PR の本文で確認してください: https://github.com/acme/web/pull/12",
    ]);
  });

  test("tells only that the parts are unknown without the URL of the pull request", () => {
    expect(
      sectionOf({ omissions: { kind: "unknown" }, pullRequestUrl: null })
        .at(-3)
        ?.trim(),
    ).toBe("PR に入れなかった部分: 確認できません");
  });

  test("does not print the text that the agent wrote outside a terminal", () => {
    const text = sectionOf({}, { showReview: false }).join("\n");

    expect([text.includes("MARK-"), text.includes("afktory show 16")]).toEqual([
      false,
      true,
    ]);
  });

  test("leaves the Issue out when the item has no link to it", () => {
    expect(sectionOf({}, { issue: false }).join("\n")).not.toContain(
      "acme/web#7",
    );
  });

  test("is not shown for an item without a leftover", () => {
    expect(show(detail({ status: "done" }), [], [], PLAIN)).not.toContain(
      HEADING,
    );
  });
});
