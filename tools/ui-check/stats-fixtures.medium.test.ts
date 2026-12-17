import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { computeMetrics, type MetricsPeriod } from "@/server/domain/metrics";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { jstDayOf, jstDayStart } from "@/shared/calendar-day";

import { seedStatsHistory } from "./stats-fixtures";

const NOW = new Date("2026-12-15T09:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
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

  test("keeps the runs that fixed the findings out of the failed runs", () => {
    expect(
      read().startedRuns.filter((run) => run.result === "failed"),
    ).toHaveLength(4);
  });
});
