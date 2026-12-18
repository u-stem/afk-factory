import { describe, expect, test } from "bun:test";

import { FIX_LIMITS } from "@/server/domain/fix-limits";

describe("FIX_LIMITS", () => {
  test("leaves a bounded number of rounds uncounted for the formatting", () => {
    expect(FIX_LIMITS.formatRounds).toBe(2);
  });
});
