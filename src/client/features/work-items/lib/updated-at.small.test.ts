import { describe, expect, test } from "bun:test";

import { showsUpdatedAt } from "@/client/features/work-items/lib/updated-at";

// 分の単位で書く書式。画面の書式(`timeStyle: "short"`)と同じ細かさ。
const toMinute = (date: Date) => date.toISOString().slice(0, 16);

describe("showsUpdatedAt", () => {
  test("shows a time in another minute", () => {
    expect(
      showsUpdatedAt(
        "2026-12-01T09:00:00.000Z",
        "2026-12-01T09:01:00.000Z",
        toMinute,
      ),
    ).toBe(true);
  });

  test("hides a time that reads the same as the creation time", () => {
    expect(
      showsUpdatedAt(
        "2026-12-01T09:00:00.000Z",
        "2026-12-01T09:00:59.000Z",
        toMinute,
      ),
    ).toBe(false);
  });
});
