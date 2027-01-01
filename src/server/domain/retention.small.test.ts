import { describe, expect, test } from "bun:test";

import {
  CANCELED_WORK_DAYS,
  canceledWorkThreshold,
  failurePurgeThreshold,
  purgeThreshold,
} from "@/server/domain/retention";

describe("purgeThreshold", () => {
  test("is 30 days before now", () => {
    expect(purgeThreshold(new Date("2026-12-31T09:00:00.000Z"))).toBe(
      new Date("2026-12-01T09:00:00.000Z").getTime(),
    );
  });
});

describe("canceledWorkThreshold", () => {
  test.each([
    [1, "2026-12-30T09:00:00.000Z"],
    [7, "2026-12-24T09:00:00.000Z"],
    [30, "2026-12-01T09:00:00.000Z"],
  ] as const)("is %d days before now", (days, expected) => {
    const now = new Date("2026-12-31T09:00:00.000Z");

    expect(new Date(canceledWorkThreshold(now, days)).toISOString()).toBe(
      expected,
    );
  });

  test("keeps the work at most as long as a deleted item", () => {
    const now = new Date("2026-12-31T09:00:00.000Z");

    expect(canceledWorkThreshold(now, Math.max(...CANCELED_WORK_DAYS))).toBe(
      purgeThreshold(now),
    );
  });
});

describe("failurePurgeThreshold", () => {
  // 日本時間では、どちらも2026年12月25日である。
  test.each(["2026-12-24T15:00:00.000Z", "2026-12-25T14:59:59.999Z"])(
    "is the start of the day in Japan, 400 days before %s",
    (now) => {
      expect(new Date(failurePurgeThreshold(new Date(now))).toISOString()).toBe(
        "2025-11-19T15:00:00.000Z",
      );
    },
  );
});
