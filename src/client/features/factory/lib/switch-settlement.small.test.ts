import { describe, expect, test } from "bun:test";

import { settleSwitch } from "@/client/features/factory/lib/switch-settlement";

describe("settleSwitch", () => {
  test.each([
    ["the latest press saved", true, true, "reload"],
    ["the latest press failed", false, true, "revert"],
    [
      "an earlier press saved while a later one is in flight",
      true,
      false,
      "reload",
    ],
    [
      "an earlier press failed while a later one is in flight",
      false,
      false,
      "ignore",
    ],
  ] as const)(
    "decides what to do when %s",
    (_case, saved, isLatest, expected) => {
      expect(settleSwitch(saved, isLatest)).toBe(expected);
    },
  );
});
