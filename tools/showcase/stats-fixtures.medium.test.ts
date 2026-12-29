import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { and, eq } from "drizzle-orm";

import { computeMetrics, type MetricsPeriod } from "@/server/domain/metrics";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { workItemStatusChanges } from "@/server/infrastructure/db/schema";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { jstDayOf, jstDayStart } from "@/shared/calendar-day";

import { pinReviewWaits, seedStatsHistory } from "./stats-fixtures";

const NOW = new Date("2026-12-15T09:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  seedStatsHistory(db, NOW);
});

afterEach(() => {
  db.$client.close();
});

// 今から `daysAgo` 日前の、JST の1日分の期間。
function dayPeriod(daysAgo: number): MetricsPeriod {
  const since = jstDayStart(jstDayOf(NOW.getTime() - daysAgo * DAY_MS));
  return { since, until: new Date(since.getTime() + DAY_MS) };
}

function read(period: MetricsPeriod = { since: null, until: null }) {
  return createSqliteMetricsSource(db).read(period, "series");
}

function outcomeCounts() {
  const input = createSqliteMetricsSource(db).read(
    { since: null, until: null },
    "full",
  );
  return computeMetrics(input).reviews.findingOutcomes.counts;
}

describe("seedStatsHistory", () => {
  test("adds eleven merged pull requests and four closed", () => {
    expect(
      read()
        .pullRequests.map((pr) => pr.outcome)
        .sort(),
    ).toEqual([
      ...Array.from({ length: 4 }, () => "closed" as const),
      ...Array.from({ length: 11 }, () => "merged" as const),
    ]);
  });

  test("gives the closed pull requests different reasons, one of them unset", () => {
    expect(
      read()
        .pullRequests.filter((pr) => pr.outcome === "closed")
        .map((pr) => pr.closeReason)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(["approach", "defect", null, "too_big"]);
  });

  test("gives no merged pull request a reason to close", () => {
    expect(
      read()
        .pullRequests.filter((pr) => pr.outcome === "merged")
        .map((pr) => pr.closeReason),
    ).toEqual(Array.from({ length: 11 }, () => null));
  });

  test("adds the runs that started, four of them failed", () => {
    expect(
      read().startedRuns.filter((run) => run.result === "failed"),
    ).toHaveLength(4);
  });

  test("adds eleven reviews", () => {
    expect(read().reviews).toHaveLength(11);
  });

  test("puts two pull requests on three days ago", () => {
    expect(read(dayPeriod(3)).pullRequests).toHaveLength(2);
  });

  test("leaves five days ago without a pull request", () => {
    expect(read(dayPeriod(5)).pullRequests).toHaveLength(0);
  });

  test("leaves two days ago without a pull request", () => {
    expect(read(dayPeriod(2)).pullRequests).toHaveLength(0);
  });

  test("leaves two days ago without a review", () => {
    expect(read(dayPeriod(2)).reviews).toHaveLength(0);
  });

  test("gives a pull request the time it waited in review", () => {
    expect(read(dayPeriod(6)).pullRequests.map((pr) => pr.inReviewMs)).toEqual([
      25 * 60 * 1000,
    ]);
  });

  test("counts a merge with no human commit as untouched material", () => {
    expect(
      read(dayPeriod(6)).pullRequests.map((pr) => pr.humanCommitCount),
    ).toEqual([0]);
  });

  test("hides the added items from the lists", () => {
    expect(
      createSqliteWorkItemRepository(db).findById("stats-history-item-1"),
    ).toBeUndefined();
  });

  test("keeps the pull requests of today and later out", () => {
    expect(
      read({
        since: new Date(NOW.getTime() - 12 * 60 * 60 * 1000),
        until: null,
      }).pullRequests,
    ).toHaveLength(0);
  });

  test("spreads the merges over every size, with the defects only in large ones", () => {
    const { bySize } = computeMetrics(
      createSqliteMetricsSource(db).read({ since: null, until: null }, "full"),
    ).byChange.pullRequests;

    expect(
      Object.entries(bySize).map(([size, group]) => [
        size,
        group.mergedCount,
        group.laterDefects.numerator,
      ]),
    ).toEqual([
      ["under_50", 2, 0],
      ["50_to_199", 3, 0],
      ["200_to_499", 2, 0],
      ["500_or_more", 3, 2],
      ["unrecorded", 1, 0],
    ]);
  });

  test("marks some of the merges as changes that need caution", () => {
    const { byFlag } = computeMetrics(
      createSqliteMetricsSource(db).read({ since: null, until: null }, "full"),
    ).byChange.pullRequests;

    expect([byFlag.flagged.mergedCount, byFlag.unflagged.mergedCount]).toEqual([
      4, 6,
    ]);
  });

  test("gives the reviews the size of the change that they read", () => {
    const { bySize } = computeMetrics(
      createSqliteMetricsSource(db).read({ since: null, until: null }, "full"),
    ).byChange.reviews;

    expect(Object.values(bySize).map((group) => group.count)).toEqual([
      2, 3, 3, 3, 0,
    ]);
  });

  test("lets the CI of one merge fail", () => {
    expect(computeMetrics(read()).postMergeCiFailures).toEqual({
      numerator: 1,
      denominator: 11,
    });
  });

  test("hands off eight findings of the added reviews", () => {
    expect(
      createSqliteMetricsSource(db).read({ since: null, until: null }, "full")
        .handedOffFindings,
    ).toHaveLength(8);
  });

  test("gives the handed off findings four outcomes of different sizes", () => {
    expect(outcomeCounts()).toEqual({
      fixed: 4,
      declined: 2,
      answered: 1,
      failed: 1,
      fixing: 0,
      undetermined: 0,
    });
  });

  test("splits the calls of one model by the effort, with a row without one", () => {
    const { byEffort } = computeMetrics(
      createSqliteMetricsSource(db).read({ since: null, until: null }, "full"),
    ).modelCalls;

    expect(
      byEffort.rows
        .filter((row) => row.model === "claude-opus-4-8")
        .map((row) => row.effort),
    ).toEqual(["high", "medium", null]);
  });

  test("leaves some launches without records", () => {
    const { launches, launchesWithRecords } = computeMetrics(
      createSqliteMetricsSource(db).read({ since: null, until: null }, "full"),
    ).modelCalls;

    expect([launches, launchesWithRecords]).toEqual([11, 9]);
  });

  test("keeps the runs that fixed the findings out of the failed runs", () => {
    expect(
      read().startedRuns.filter((run) => run.result === "failed"),
    ).toHaveLength(4);
  });
});

describe("pinReviewWaits", () => {
  const WAIT_MS = 3 * 60 * 1000;

  // `startedAt` に確認待ちに入り、`gapMs` 後に完了になるタスクを足す。`laterMs` があれば、その後(入った時刻から数える)に、次の移り変わりも足す。
  function addItemWithReview(
    id: string,
    gapMs: number,
    options: { startedAt?: Date; laterMs?: number } = {},
  ) {
    const start = options.startedAt ?? new Date(NOW.getTime() - 60 * 60 * 1000);
    createSqliteWorkItemRepository(db).add({
      id,
      title: id,
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      source: "ui",
      status: "done",
      createdAt: start,
      updatedAt: start,
    });
    const rows: [string, string, Date][] = [
      ["running", "in_review", start],
      ["in_review", "done", new Date(start.getTime() + gapMs)],
    ];
    if (options.laterMs !== undefined) {
      rows.push([
        "done",
        "archived",
        new Date(start.getTime() + options.laterMs),
      ]);
    }
    for (const [fromStatus, toStatus, changedAt] of rows) {
      db.insert(workItemStatusChanges)
        .values({
          workItemId: id,
          runId: null,
          fromStatus,
          toStatus,
          changedAt,
          reason: "test",
          actor: "factory",
        })
        .run();
    }
  }

  // タスクが `toStatus` に移った時刻(UTC のミリ秒)。
  function movedTo(id: string, toStatus: string): number | undefined {
    return db
      .select({ changedAt: workItemStatusChanges.changedAt })
      .from(workItemStatusChanges)
      .where(
        and(
          eq(workItemStatusChanges.workItemId, id),
          eq(workItemStatusChanges.toStatus, toStatus),
        ),
      )
      .get()
      ?.changedAt.getTime();
  }

  function waitOf(id: string): number | undefined {
    const from = movedTo(id, "in_review");
    const to = movedTo(id, "done");
    return from === undefined || to === undefined ? undefined : to - from;
  }

  test.each([
    ["a short wait", 7_000],
    ["a long wait", 11 * 60 * 1000],
  ])("sets %s to the same length", (_case, gapMs) => {
    addItemWithReview("flow-a", gapMs);
    pinReviewWaits(db, NOW);

    expect(waitOf("flow-a")).toBe(WAIT_MS);
  });

  test("keeps the time the item went into review", () => {
    addItemWithReview("flow-a", 7_000);
    const before = movedTo("flow-a", "in_review");
    pinReviewWaits(db, NOW);

    expect(movedTo("flow-a", "in_review")).toBe(before);
  });

  test("does not move the time the item left review past now", () => {
    // 確認待ちに入って1分後が今。3分後にすると、未来になる。
    addItemWithReview("flow-a", 5_000, {
      startedAt: new Date(NOW.getTime() - 60 * 1000),
    });
    pinReviewWaits(db, NOW);

    expect(movedTo("flow-a", "done")).toBe(NOW.getTime());
  });

  test("does not move the time the item left review past its next change", () => {
    addItemWithReview("flow-a", 7_000, { laterMs: 20_000 });
    pinReviewWaits(db, NOW);

    expect(movedTo("flow-a", "done")).toBe(movedTo("flow-a", "archived"));
  });

  test("leaves the wait of the added history alone", () => {
    pinReviewWaits(db, NOW);

    expect(read(dayPeriod(6)).pullRequests.map((pr) => pr.inReviewMs)).toEqual([
      25 * 60 * 1000,
    ]);
  });
});
