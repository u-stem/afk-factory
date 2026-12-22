import { describe, expect, test } from "bun:test";

import {
  startAfterInputOf,
  startAfterToSend,
} from "@/client/features/work-items/lib/start-after-input";

// 入力は、この端末の時間帯の日時なので、期待する時刻も、端末の時間帯で作る。
const AT = new Date(2026, 0, 4, 9, 5);

describe("startAfterInputOf", () => {
  test("writes the time in the time zone of this device", () => {
    expect(startAfterInputOf(AT.toISOString())).toBe("2026-01-04T09:05");
  });

  test("leaves the seconds out", () => {
    const withSeconds = new Date(AT.getTime() + 59_000);

    expect(startAfterInputOf(withSeconds.toISOString())).toBe(
      "2026-01-04T09:05",
    );
  });

  test.each([
    ["null", null],
    ["a missing field", undefined],
  ])("is empty for %s", (_case, startAfter) => {
    expect(startAfterInputOf(startAfter)).toBe("");
  });
});

describe("startAfterToSend", () => {
  test("reads the input in the time zone of this device", () => {
    expect(startAfterToSend("2026-01-04T09:05")).toBe(AT.toISOString());
  });

  test("sends null for an empty input", () => {
    expect(startAfterToSend("")).toBeNull();
  });

  test("sends an unreadable input as it is, so that the server refuses it", () => {
    expect(startAfterToSend("someday")).toBe("someday");
  });
});
