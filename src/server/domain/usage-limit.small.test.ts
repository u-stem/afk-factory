import { describe, expect, test } from "bun:test";

import {
  activeUsageLimitEndMs,
  UNKNOWN_RESET_WAIT_MS,
  usageLimitEndMs,
} from "@/server/domain/usage-limit";

const REPORTED = new Date("2026-12-04T09:00:00.000Z");
const RESETS = new Date("2026-12-04T10:00:00.000Z");

describe("usageLimitEndMs", () => {
  test("uses the reported reset time", () => {
    expect(usageLimitEndMs(RESETS, REPORTED)).toBe(RESETS.getTime());
  });

  test("waits a fixed time after the report without a reset time", () => {
    expect(usageLimitEndMs(null, REPORTED)).toBe(
      REPORTED.getTime() + UNKNOWN_RESET_WAIT_MS,
    );
  });
});

describe("activeUsageLimitEndMs", () => {
  test("returns the latest end still ahead", () => {
    expect(activeUsageLimitEndMs([150, 120, 90], 100)).toBe(150);
  });

  test.each([
    ["every end has passed", [50, 100]],
    ["there is no limit", []],
  ])("returns null when %s", (_case, ends) => {
    expect(activeUsageLimitEndMs(ends, 100)).toBeNull();
  });
});
