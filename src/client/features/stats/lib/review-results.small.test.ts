import { describe, expect, test } from "bun:test";

import {
  metrics,
  prePrReviewMetrics,
  reviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  auditsEmptyText,
  findingFollowUpRows,
  missedRows,
  reviewResultsTable,
} from "@/client/features/stats/lib/review-results";
import type { AuditProposals, Metrics } from "@/shared/api-types";

type Outcomes = Metrics["reviews"]["findingOutcomes"];

const FULL = metrics({
  reviews: reviewMetrics({
    count: 459,
    withMust: { numerator: 52, denominator: 429 },
    withoutFindings: { numerator: 140, denominator: 429 },
    findingCounts: { must: 71, nits: 361, imo: 359, q: 18 },
  }),
  prePrReviews: prePrReviewMetrics({
    outcomeCounts: { reviewed: 188, failed: 2, skipped: 3 },
    withMust: { numerator: 38, denominator: 187 },
    withoutFindings: { numerator: 10, denominator: 187 },
    findingCounts: { must: 60, nits: 260, imo: 309, q: 15 },
    agreement: {
      pairCount: 131,
      bothMust: 10,
      preOnlyMust: 20,
      postOnlyMust: 12,
      neitherMust: 89,
    },
  }),
});

describe("reviewResultsTable", () => {
  test("puts the reviews before and after the pull request side by side", () => {
    expect(
      reviewResultsTable(FULL).columns.map((column) => column.label),
    ).toEqual(["PR 前", "PR 後"]);
  });

  test("writes how often they ran, how they ended and what they found", () => {
    expect(
      reviewResultsTable(FULL).rows.map((row) => [
        row.label,
        ...row.cells.map((cell) => cell.text),
      ]),
    ).toEqual([
      ["レビューの回数", "188", "459"],
      ["MUST のあるレビュー", "20%", "12%"],
      ["指摘のないレビュー", "5%", "33%"],
      ["MUST の指摘", "60", "71"],
      ["NITS の指摘", "260", "361"],
      ["IMO の指摘", "309", "359"],
      ["Q の指摘", "15", "18"],
    ]);
  });

  test("keeps every row in a period without a review", () => {
    expect(
      reviewResultsTable(metrics()).rows.map((row) =>
        row.cells.map((cell) => cell.text),
      ),
    ).toEqual([
      ["0", "0"],
      ["—", "—"],
      ["—", "—"],
      ["0", "0"],
      ["0", "0"],
      ["0", "0"],
      ["0", "0"],
    ]);
  });
});

function outcomes(
  handedOffCount: number,
  counts: Partial<Outcomes["counts"]>,
): Metrics["reviews"] {
  const { findingOutcomes } = reviewMetrics();
  return reviewMetrics({
    findingOutcomes: {
      ...findingOutcomes,
      handedOffCount,
      counts: { ...findingOutcomes.counts, ...counts },
    },
  });
}

describe("findingFollowUpRows", () => {
  test("writes the fixed findings as a ratio of the handed off ones, and the rest as counts", () => {
    const rows = findingFollowUpRows(
      outcomes(488, { fixed: 466, declined: 15, answered: 6, undetermined: 1 }),
    );

    expect(rows.map((row) => [row.label, row.value])).toEqual([
      ["修正済み", "95%（466 / 488）"],
      ["見送り", "15件"],
      ["回答済み", "6件"],
    ]);
  });

  test("draws a bar only for the ratio", () => {
    const rows = findingFollowUpRows(outcomes(10, { fixed: 5, declined: 5 }));

    expect(rows.map((row) => row.bar)).toEqual([
      { percent: 50 },
      undefined,
      undefined,
    ]);
  });

  test("adds the fixes that failed and the ones under way only when there are some", () => {
    const rows = findingFollowUpRows(outcomes(4, { failed: 1, fixing: 3 }));

    expect(rows.slice(3).map((row) => [row.label, row.value])).toEqual([
      ["修正に失敗", "1件"],
      ["修正中", "3件"],
    ]);
  });

  test("keeps the rows when nothing was handed off", () => {
    expect(
      findingFollowUpRows(outcomes(0, {})).map((row) => row.value),
    ).toEqual(["—", "0件", "0件"]);
  });
});

function audits(
  overrides: Partial<AuditProposals["audits"]> = {},
): AuditProposals["audits"] {
  return { total: 135, clean: 38, found: 97, unreadable: 1, ...overrides };
}

describe("missedRows", () => {
  test("writes what the reviews and the merges let through", () => {
    expect(
      missedRows(FULL, audits()).map((row) => [row.label, row.value]),
    ).toEqual([
      ["PR 前のレビューが見逃した MUST", "9%（12 / 131）"],
      ["マージ後の監査で指摘あり", "72%（97 / 135）"],
    ]);
  });

  test("draws the share of both", () => {
    expect(missedRows(FULL, audits()).map((row) => row.bar)).toEqual([
      { percent: (12 / 131) * 100 },
      { percent: (97 / 135) * 100 },
    ]);
  });

  test("keeps the rows with dashes when there is nothing to compare", () => {
    expect(
      missedRows(metrics(), audits({ total: 0, clean: 0, found: 0 })).map(
        (row) => row.value,
      ),
    ).toEqual(["—", "—"]);
  });
});

describe("auditsEmptyText", () => {
  test("says that the setting is off when nothing was audited", () => {
    expect(auditsEmptyText({ enabled: false, auditTotal: 0 })).toBe(
      "マージした PR の監査が無効になっています。",
    );
  });

  test("says that the period has no audit when the setting is on", () => {
    expect(auditsEmptyText({ enabled: true, auditTotal: 0 })).toBe(
      "この期間に、監査はありません。",
    );
  });

  test("does not blame the setting when an earlier audit ran in the period", () => {
    expect(auditsEmptyText({ enabled: false, auditTotal: 3 })).toBeUndefined();
  });
});
