import { describe, expect, test } from "bun:test";

import {
  isRetryable,
  retryFailureOf,
} from "@/client/features/work-items/lib/retry";

describe("isRetryable", () => {
  test.each([
    ["failed", true],
    ["canceled", true],
    ["todo", false],
    ["running", false],
    ["in_review", false],
    ["done", false],
  ] as const)(
    "allows retrying only failed or canceled items (%s)",
    (status, expected) => {
      expect(isRetryable(status)).toBe(expected);
    },
  );
});

describe("retryFailureOf", () => {
  test.each(["not_found", "conflict"] as const)(
    "reloads and says the item changed (%s)",
    (reason) => {
      expect(retryFailureOf(reason)).toEqual({
        reload: true,
        message: "この項目の状態が変わっていたため、やり直せませんでした。",
      });
    },
  );

  test.each(["network", "server"] as const)(
    "asks to try again without reloading (%s)",
    (reason) => {
      expect(retryFailureOf(reason)).toEqual({
        reload: false,
        message: "やり直せませんでした。もう一度お試しください。",
      });
    },
  );
});
