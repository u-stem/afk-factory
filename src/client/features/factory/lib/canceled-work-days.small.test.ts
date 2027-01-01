import { describe, expect, test } from "bun:test";

import {
  CANCELED_WORK_DAYS_OPTIONS,
  countNewlyExpiredWork,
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

describe("countNewlyExpiredWork", () => {
  const NOW_MS = Date.parse("2026-12-31T09:00:00.000Z");

  test("counts the work canceled at least as long ago as the new days", () => {
    const canceledAt = [
      "2026-12-20T09:00:00.000Z",
      "2026-12-24T09:00:00.000Z",
      "2026-12-24T09:00:00.001Z",
    ];

    expect(countNewlyExpiredWork(canceledAt, { from: 30, to: 7 }, NOW_MS)).toBe(
      2,
    );
  });

  test("leaves out the work that the current days already remove", () => {
    const canceledAt = ["2026-12-24T09:00:00.000Z", "2026-12-24T09:00:00.001Z"];

    expect(countNewlyExpiredWork(canceledAt, { from: 7, to: 3 }, NOW_MS)).toBe(
      1,
    );
  });

  test("counts nothing for a longer time", () => {
    const canceledAt = ["2026-12-24T09:00:00.000Z"];

    expect(countNewlyExpiredWork(canceledAt, { from: 3, to: 7 }, NOW_MS)).toBe(
      0,
    );
  });
});
