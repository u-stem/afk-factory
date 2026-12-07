import { describe, expect, test } from "bun:test";

import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";

describe("CLOSE_REASONS", () => {
  test("lists every reason that has a label, once", () => {
    const reasons: string[] = [...CLOSE_REASONS].sort();
    expect(reasons).toEqual(Object.keys(CLOSE_REASON_LABELS).sort());
  });
});
