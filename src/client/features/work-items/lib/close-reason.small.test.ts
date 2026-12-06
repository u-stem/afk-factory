import { describe, expect, test } from "bun:test";

import {
  CLOSE_REASON_LABELS,
  CLOSE_REASONS,
  toCloseReason,
} from "@/client/features/work-items/lib/close-reason";

describe("CLOSE_REASONS", () => {
  test("lists every reason that has a label, once", () => {
    const reasons: string[] = [...CLOSE_REASONS].sort();
    expect(reasons).toEqual(Object.keys(CLOSE_REASON_LABELS).sort());
  });
});

describe("toCloseReason", () => {
  test.each(CLOSE_REASONS)("reads a close reason (%s)", (reason) => {
    expect(toCloseReason(reason)).toBe(reason);
  });

  test.each(["", "nope"])("refuses an unknown value (%s)", (value) => {
    expect(toCloseReason(value)).toBeUndefined();
  });
});
