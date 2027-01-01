import { describe, expect, test } from "bun:test";

import {
  CANCELED_WORK_DAYS_OPTIONS,
  countExpiredWork,
  parseCanceledWorkDays,
} from "@/client/features/factory/lib/canceled-work-days";
import { CANCELED_WORK_DAYS } from "@/server/domain/retention";

describe("CANCELED_WORK_DAYS_OPTIONS", () => {
  test("lists the values of the server in its order", () => {
    expect(CANCELED_WORK_DAYS_OPTIONS.map((option) => option.value)).toEqual([
      ...CANCELED_WORK_DAYS,
    ]);
  });

  test("writes each choice as a number of days", () => {
    expect(CANCELED_WORK_DAYS_OPTIONS.map((option) => option.label)).toEqual([
      "1日",
      "3日",
      "7日",
      "14日",
      "30日",
    ]);
  });
});

describe("parseCanceledWorkDays", () => {
  test("returns the number that the select returned", () => {
    expect(parseCanceledWorkDays("7")).toBe(7);
  });

  test("returns undefined for a number out of the list", () => {
    expect(parseCanceledWorkDays("5")).toBeUndefined();
  });
});

describe("countExpiredWork", () => {
  const NOW_MS = Date.parse("2026-12-31T09:00:00.000Z");

  test("counts the work canceled at least as long ago as the days", () => {
    const canceledAt = [
      "2026-12-20T09:00:00.000Z",
      "2026-12-24T09:00:00.000Z",
      "2026-12-24T09:00:00.001Z",
    ];

    expect(countExpiredWork(canceledAt, 7, NOW_MS)).toBe(2);
  });
});
