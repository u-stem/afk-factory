import { describe, expect, test } from "bun:test";

import {
  canceledCleanupDueMs,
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

describe("canceledCleanupDueMs", () => {
  test("waits as long as the deletion does", () => {
    const canceledAt = new Date("2026-12-04T09:00:00.000Z");

    expect(canceledCleanupDueMs(canceledAt) - canceledAt.getTime()).toBe(
      canceledAt.getTime() - purgeThreshold(canceledAt),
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
