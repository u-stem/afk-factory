import { describe, expect, test } from "bun:test";

import { cli, detail, json, run, summary } from "@/cli/fakes.test-support";
import type { Run } from "@/shared/api-types";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  status: "in_review",
});

const REVIEW_ID = "0192ce07-0000-7000-8000-000000000021";

const REPORT: NonNullable<Run["reviewReport"]> = {
  outcome: "reviewed",
  stopReason: null,
  summary: "総評: 読みました",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "executing",
  executed: true,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

function routes(reviewRuns: Response) {
  return {
    "GET /api/work-items": json({
      items: [ITEM],
      doneCount: 0,
      doneCountByProduct: {},
    }),
    [`GET /api/work-items/${ITEM.id}`]: json(
      detail({
        id: ITEM.id,
        number: 16,
        status: "in_review",
        review: {
          id: REVIEW_ID,
          number: 21,
          status: "done",
          findingCount: 0,
          rereviewPending: false,
          findingFixWait: null,
        },
      }),
    ),
    [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: [] }),
    [`GET /api/work-items/${REVIEW_ID}/runs`]: reviewRuns,
    "GET /api/products": json({ items: [] }),
  };
}

const REVIEW_RUNS = json({
  items: [run({ result: "succeeded", reviewReport: REPORT })],
});

describe("afktory show of an item whose pull request has a review", () => {
  test("reads the runs of the review and prints its latest result", async () => {
    const result = await cli(["show", "16", "--result"], routes(REVIEW_RUNS));

    expect(result.stdout).toContain(
      "PR のレビュー\n  AFK-21 指摘なし · 1回目 · 12月4日 9:10\n  指摘はありません。\n  概要(引用)\n  │ 総評: 読みました\n  全文を読むには: afktory show 21 --result\n",
    );
  });

  test("withholds the headline outside a terminal without --result", async () => {
    const result = await cli(["show", "16"], routes(REVIEW_RUNS));

    expect(result.stdout).toContain(
      "  総評は端末でないため表示していません。端末で afktory show 21 を開いて読んでください\n",
    );
    expect(result.stdout).not.toContain("総評: 読みました");
  });

  test("prints the headline on a terminal", async () => {
    const result = await cli(["show", "16"], routes(REVIEW_RUNS), {
      outIsTty: true,
    });

    expect(result.stdout).toContain("総評: 読みました");
  });

  test("prints no section when the review is gone", async () => {
    const result = await cli(
      ["show", "16"],
      routes(json({ error: "not found" }, 404)),
    );

    expect([result.code, result.stdout]).toEqual([
      0,
      expect.not.stringContaining("PR のレビュー"),
    ]);
  });

  test("still prints the item when the runs of the review cannot be read", async () => {
    const result = await cli(
      ["show", "16"],
      routes(json({ error: "unavailable" }, 503)),
    );

    expect([result.code, result.stdout]).toEqual([
      0,
      expect.stringContaining(
        "PR のレビュー\n  PR のレビューを読み込めませんでした。\n",
      ),
    ]);
    expect(result.stdout).toContain("説明");
  });

  test("does not read the review for --json", async () => {
    const result = await cli(["show", "16", "--json"], routes(REVIEW_RUNS));

    expect(result.calls.map((call) => call.path)).not.toContain(
      `/api/work-items/${REVIEW_ID}/runs`,
    );
  });
});
