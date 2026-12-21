import { describe, expect, test } from "bun:test";

import {
  parseStoredAutoReview,
  stringifyAutoReview,
} from "@/server/infrastructure/auto-review-record";

describe("parseStoredAutoReview", () => {
  test("reads back what was stored", () => {
    expect(
      parseStoredAutoReview(stringifyAutoReview(["high_risk", "many_lines"])),
    ).toEqual(["high_risk", "many_lines"]);
  });

  test("answers null when nothing was stored", () => {
    expect(parseStoredAutoReview(null)).toBeNull();
  });

  test("drops the keys that are no longer known", () => {
    expect(parseStoredAutoReview('["gone","many_lines"]')).toEqual([
      "many_lines",
    ]);
  });

  test.each([
    ["text that is not JSON", "{"],
    ["JSON that is not a list of words", '{"reason":"high_risk"}'],
    ["a list without a known key", '["gone"]'],
  ])("answers null for %s", (_name, stored) => {
    expect(parseStoredAutoReview(stored)).toBeNull();
  });
});
