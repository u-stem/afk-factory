import { describe, expect, test } from "bun:test";

import {
  finishedAtLabelOf,
  isBeforeStart,
} from "@/client/features/work-items/lib/detail-attributes";

describe("isBeforeStart", () => {
  test.each(["todo", "on_hold"] as const)(
    "is true until the factory starts the item (%s)",
    (status) => {
      expect(isBeforeStart(status)).toBe(true);
    },
  );

  test.each(["running", "awaiting_input", "in_review", "done"] as const)(
    "is false once the item has started (%s)",
    (status) => {
      expect(isBeforeStart(status)).toBe(false);
    },
  );
});

describe("finishedAtLabelOf", () => {
  test("names the time a canceled item was canceled", () => {
    expect(finishedAtLabelOf("canceled")).toBe("中止日時");
  });

  test("names the time a finished item was finished", () => {
    expect(finishedAtLabelOf("done")).toBe("完了日時");
  });
});
