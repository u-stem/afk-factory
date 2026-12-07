import { describe, expect, test } from "bun:test";

import { toCloseReason } from "@/client/features/work-items/lib/close-reason";
import { CLOSE_REASONS } from "@/shared/close-reason-text";

describe("toCloseReason", () => {
  test.each(CLOSE_REASONS)("reads a close reason (%s)", (reason) => {
    expect(toCloseReason(reason)).toBe(reason);
  });

  test.each(["", "nope"])("refuses an unknown value (%s)", (value) => {
    expect(toCloseReason(value)).toBeUndefined();
  });
});
