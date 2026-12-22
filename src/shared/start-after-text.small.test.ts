import { describe, expect, test } from "bun:test";

import { startAfterText } from "@/shared/start-after-text";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");
const FUTURE = "2026-12-24T08:00:00.000Z";

describe("startAfterText", () => {
  test.each([
    ["a queued item", "todo", FUTURE, "12月24日 17:00 から"],
    ["an item on hold", "on_hold", FUTURE, "12月24日 17:00 から"],
    [
      "a time in the next year",
      "todo",
      "2027-01-04T00:05:00.000Z",
      "2027年1月4日 9:05 から",
    ],
    ["an item without a time", "todo", null, undefined],
    ["a time that passed", "todo", "2026-12-21T00:00:00.000Z", undefined],
    ["an item that started", "running", FUTURE, undefined],
  ] as const)("writes the time of %s", (_case, status, startAfter, text) => {
    expect(startAfterText({ status, startAfter }, NOW, "Asia/Tokyo")).toBe(
      text,
    );
  });
});
