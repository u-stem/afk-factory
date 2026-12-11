import { describe, expect, test } from "bun:test";

import { cli, detail, json, run, summary } from "@/cli/fakes.test-support";
import type { Run } from "@/shared/api-types";

const REVIEW = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "acme/blog#31 のレビュー: 検索を足す",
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
      severity: "major",
      title: "空の語で全件を返す",
      body: "空の語を断っていません。\n\n直してください。",
    },
    {
      path: "docs/search.md",
      line: null,
      severity: "minor",
      title: "",
      body: "",
    },
  ],
  unverified: ["テストは流していません"],
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "read_only",
  executed: false,
  unstructured: false,
  truncated: false,
};

const PULL_REQUEST = {
  repository: "acme/blog",
  number: 31,
  url: "https://github.com/acme/blog/pull/31",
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

const LABELS = ["レビュー結果", "  概要", "  指摘", "  確かめていないこと"];

describe("afkctl show of a review", () => {
  test("prints the sections of the review in order, each with its label", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(
      result.stdout.split("\n").filter((line) => LABELS.includes(line)),
    ).toEqual(LABELS);
  });

  test("tells the mode, the reviewed commit and the pull request", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "  コードは動かしていません。この PR は、読むだけにしています。\n  レビューした版: 0123456\n  PR: acme/blog#31 https://github.com/acme/blog/pull/31\n",
    );
  });

  test("prints a finding with its severity, its place, its title and its body", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "  1. 重要 · src/search.ts:12\n     空の語で全件を返す\n  │ 空の語を断っていません。\n  │\n  │ 直してください。\n",
    );
  });

  test("prints a finding of the whole file by its path only", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain("  2. 軽微 · docs/search.md\n");
  });

  test("tells that there is no finding", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: { ...REPORT, findings: [] } }),
    );

    expect(result.stdout).toContain("  指摘\n  指摘はありません。\n");
  });

  test("leaves out the findings of an unstructured review", async () => {
    const result = await cli(
      ["show", "16"],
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

  test("leaves out the pull request line when the item has none", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({ pullRequest: null }, { reviewReport: REPORT }),
    );

    expect(result.stdout).not.toContain("  PR: ");
  });

  test("tells that a part of the review was left out", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: { ...REPORT, truncated: true } }),
    );

    expect(result.stdout).toContain("  長いため、一部を省いています。\n");
  });

  test("tells that nothing was written to GitHub", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "  この結果は、ファクトリーの中だけにあります。GitHub には書いていません。\n",
    );
  });

  test("tells that the review could not be read, not that there is none", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: null, reviewReportUnreadable: true }),
    );

    expect(result.stdout).toContain("  レビュー結果を読み込めませんでした。\n");
  });

  test("prints no result section for a run that has no review", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: null, reviewReportUnreadable: false }),
    );

    expect(result.stdout).not.toContain("レビュー結果");
  });

  test("tells how to finish the item when the result can be confirmed", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({ confirmRunId: "run-1" }, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain("読んだら: afkctl confirm 16 --run 1");
  });

  test("names the origin by the pull request", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf({}, { reviewReport: REPORT }),
    );

    expect(result.stdout).toContain(
      "GitHub の PR acme/blog#31 https://github.com/acme/blog/pull/31",
    );
  });

  test("strips the control characters that the agent wrote", async () => {
    const result = await cli(
      ["show", "16"],
      routesOf(
        {},
        { reviewReport: { ...REPORT, summary: "ok\u001b[31mred\u001b[0m" } },
      ),
    );

    expect(result.stdout).not.toContain("\u001b");
  });
});
