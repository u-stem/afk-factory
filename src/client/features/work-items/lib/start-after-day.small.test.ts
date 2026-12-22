import { describe, expect, test } from "bun:test";

import {
  pickDay,
  selectableDays,
  startAfterDate,
  startAfterLabel,
  timeOf,
  withTime,
} from "@/client/features/work-items/lib/start-after-day";
import { acceptsStartAfter } from "@/server/domain/start-after";

// 値は、この端末の時間帯の日時なので、今の時刻も、期待する日時も、端末の時間帯で作る。
// 2026年12月22日は火曜である。
const NOW = new Date(2026, 11, 22, 14, 30);
const TODAY = new Date(2026, 11, 22);
const TOMORROW = new Date(2026, 11, 23);

describe("startAfterDate", () => {
  test("reads the value in the time zone of this device", () => {
    expect(startAfterDate("2026-12-23T09:05")).toEqual(
      new Date(2026, 11, 23, 9, 5),
    );
  });

  test.each(["", "someday"])("reads nothing from %p", (value) => {
    expect(startAfterDate(value)).toBeUndefined();
  });
});

describe("startAfterLabel", () => {
  test.each([
    ["2026-12-23T09:00", "12月23日（水） 9:00"],
    ["2026-12-27T21:05", "12月27日（日） 21:05"],
    ["2027-01-04T09:00", "2027年1月4日（月） 9:00"],
  ])("writes %s", (value, expected) => {
    expect(startAfterLabel(value, NOW)).toBe(expected);
  });

  test("shows a value that cannot be read as it is", () => {
    expect(startAfterLabel("someday", NOW)).toBe("someday");
  });
});

describe("selectableDays", () => {
  test("runs from today to 365 days later", () => {
    expect(selectableDays(NOW)).toEqual({
      first: TODAY,
      last: new Date(2027, 11, 22),
    });
  });

  test("ends on a day whose every time the server accepts", () => {
    const midnight = new Date(2026, 11, 22);
    const { last } = selectableDays(midnight);
    const latest = startAfterDate(
      withTime(pickDay(last, "", midnight), "23:59"),
    );

    expect(latest && acceptsStartAfter(latest, midnight)).toBe(true);
  });

  test("starts tomorrow in the last minute of today", () => {
    expect(selectableDays(new Date(2026, 11, 22, 23, 59)).first).toEqual(
      TOMORROW,
    );
    expect(selectableDays(new Date(2026, 11, 22, 23, 58, 59)).first).toEqual(
      TODAY,
    );
  });
});

describe("pickDay", () => {
  test("starts at 9:00 when no start time is set", () => {
    expect(pickDay(TOMORROW, "", NOW)).toBe("2026-12-23T09:00");
  });

  test("keeps the time when another day is picked", () => {
    expect(pickDay(TOMORROW, "2026-12-30T17:45", NOW)).toBe("2026-12-23T17:45");
  });

  test.each([
    ["before 9:00", new Date(2026, 11, 22, 8, 59), "2026-12-22T09:00"],
    ["at 9:00", new Date(2026, 11, 22, 9), "2026-12-22T10:00"],
    ["in the afternoon", NOW, "2026-12-22T15:00"],
    [
      "when the next hour is tomorrow",
      new Date(2026, 11, 22, 23, 10),
      "2026-12-22T23:59",
    ],
  ])("finds a time left in today %s", (_case, now, expected) => {
    expect(pickDay(TODAY, "", now)).toBe(expected);
  });

  test("keeps a time of today that is still ahead", () => {
    expect(pickDay(TODAY, "2026-12-30T14:31", NOW)).toBe("2026-12-22T14:31");
  });

  test("moves a kept time that passed today to the next hour", () => {
    expect(pickDay(TODAY, "2026-12-23T09:00", NOW)).toBe("2026-12-22T15:00");
  });
});

describe("the time of the value", () => {
  test("is read as the value of the time field", () => {
    expect(timeOf("2026-12-23T09:05")).toBe("09:05");
  });

  test("is empty when no start time is set", () => {
    expect(timeOf("")).toBe("");
  });

  test("is replaced without touching the day", () => {
    expect(withTime("2026-12-23T09:05", "17:30")).toBe("2026-12-23T17:30");
  });

  test("stays when a part of the field was erased", () => {
    expect(withTime("2026-12-23T09:05", "")).toBe("2026-12-23T09:05");
  });
});
