import { describe, expect, test } from "bun:test";

import { purgeThreshold } from "@/server/domain/retention";

describe("purgeThreshold", () => {
  test("is 30 days before now", () => {
    expect(purgeThreshold(new Date("2026-12-31T09:00:00.000Z"))).toBe(
      new Date("2026-12-01T09:00:00.000Z").getTime(),
    );
  });
});
