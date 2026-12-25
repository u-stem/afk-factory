import { describe, expect, test } from "bun:test";

import {
  decideInternalErrorSurge,
  INTERNAL_ERROR_SURGE_LIMITS,
  type InternalErrorHour,
  type InternalErrorSurge,
} from "@/server/domain/internal-error-surge";

const HOUR_MS = 60 * 60 * 1000;
// 区切りの途中の時刻。
const NOW = new Date("2026-12-25T06:20:00.000Z");
const CURRENT = Date.parse("2026-12-25T06:00:00.000Z");
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");

// `back` 個前の区切りの中の時刻。
function hoursAgo(back: number): Date {
  return new Date(NOW.getTime() - back * HOUR_MS);
}

// `from` 個前から `to` 個前までの区切りに、同じ件数を置く。
function hours(from: number, to: number, count: number): InternalErrorHour[] {
  return Array.from({ length: from - to + 1 }, (_, index) => ({
    bucketStart: CURRENT - (from - index) * HOUR_MS,
    count,
  }));
}

function surge(
  startedHoursAgo: number,
  endedHoursAgo: number | null,
  threshold: number = INTERNAL_ERROR_SURGE_LIMITS.minThreshold,
): InternalErrorSurge {
  return {
    startedAt: hoursAgo(startedHoursAgo),
    threshold,
    endedAt: endedHoursAgo === null ? null : hoursAgo(endedHoursAgo),
  };
}

function decide(
  counts: readonly InternalErrorHour[],
  surges: readonly InternalErrorSurge[] = [],
  recordedSince: Date | null = LONG_AGO,
) {
  return decideInternalErrorSurge({
    now: NOW,
    hours: counts,
    recordedSince,
    surges,
  });
}

describe("the start of a surge", () => {
  test.each([
    ["19 errors in two hours", 9, 10, { kind: "none" }],
    ["20 errors in two hours", 10, 10, { kind: "start", threshold: 20 }],
    ["20 errors in this hour", 0, 20, { kind: "start", threshold: 20 }],
    ["20 errors in the hour before", 20, 0, { kind: "start", threshold: 20 }],
  ] as const)(
    "with few errors before, for %s",
    (_case, before, now, result) => {
      expect(decide([...hours(1, 1, before), ...hours(0, 0, now)])).toEqual(
        result,
      );
    },
  );

  test("does not add the errors of three hours", () => {
    expect(decide([...hours(2, 2, 15), ...hours(0, 0, 15)])).toEqual({
      kind: "none",
    });
  });

  // ふだんの7日は、1時間に10件。2時間の平均は20件で、境は100件である。
  test.each([
    [99, { kind: "none" }],
    [100, { kind: "start", threshold: 100 }],
  ] as const)(
    "needs five times the usual number where errors are common (%d)",
    (count, result) => {
      expect(decide([...hours(169, 2, 10), ...hours(0, 0, count)])).toEqual(
        result,
      );
    },
  );

  test("does not take the hours before the last seven days as usual", () => {
    expect(decide([...hours(170, 170, 5000), ...hours(0, 0, 20)])).toEqual({
      kind: "start",
      threshold: 20,
    });
  });

  test("takes the usual number from the recorded hours only", () => {
    // 記録は、始まりの判断に使う2つの区切りより前に、48時間ある。
    const counts = [...hours(49, 2, 10), ...hours(0, 0, 99)];

    expect(decide(counts, [], hoursAgo(49))).toEqual({ kind: "none" });
  });

  test("divides the few hours after a long surge by a day", () => {
    // 2時間で48件。2時間で割ると境は240件、1日で割ると20件である。
    const counts = [...hours(3, 2, 24), ...hours(0, 0, 20)];

    expect(decide(counts, [surge(400, 4)])).toEqual({
      kind: "start",
      threshold: 20,
    });
  });

  // 始まりの判断に使う2つの区切りより前に、24時間の記録が要る。
  test.each([
    ["has not begun", null, { kind: "none" }],
    ["has just begun", NOW, { kind: "none" }],
    ["is an hour short of a day", hoursAgo(24), { kind: "none" }],
    ["covers a day", hoursAgo(25), { kind: "start", threshold: 20 }],
  ] as const)(
    "needs a day of the record to know the usual number: it %s",
    (_case, since, result) => {
      expect(decide(hours(0, 0, 1000), [], since)).toEqual(result);
    },
  );

  test("takes the errors after a past surge as usual", () => {
    const counts = [...hours(29, 2, 100), ...hours(0, 0, 150)];

    expect(decide(counts, [surge(60, 30)])).toEqual({ kind: "none" });
  });

  test("keeps the limit of the last surge until a day has passed after it", () => {
    const counts = [...hours(168, 27, 1000), ...hours(0, 0, 99)];

    expect([
      decide(counts, [surge(400, 24, 100)]),
      decide(counts, [surge(400, 26, 100)]),
    ]).toEqual([{ kind: "none" }, { kind: "start", threshold: 20 }]);
  });

  test("leaves a past surge, and the hour that started it, out of the usual number", () => {
    const past = [...hours(31, 24, 500)];

    expect([
      decide([...past, ...hours(0, 0, 20)], [surge(30, 24)]),
      decide([...past, ...hours(0, 0, 20)]),
    ]).toEqual([{ kind: "start", threshold: 20 }, { kind: "none" }]);
  });

  test("leaves out the time of a past surge as well as its errors", () => {
    // ふだんは1時間に10件の環境で、7日のうち4日が急増だった。時間を除かないと、境が半分より低くなる。
    const counts = [
      ...hours(169, 121, 10),
      ...hours(120, 24, 300),
      ...hours(23, 2, 10),
      ...hours(0, 0, 99),
    ];

    expect(decide(counts, [surge(119, 24)])).toEqual({ kind: "none" });
  });

  test("finds a small surge after a long one", () => {
    const counts = [...hours(168, 8, 1000), ...hours(0, 0, 25)];

    expect(decide(counts, [surge(400, 2)])).toEqual({
      kind: "start",
      threshold: 20,
    });
  });
});

describe("the end of a surge", () => {
  test.each([
    ["goes on", 0, 30],
    ["falls just below the limit that started it", 0, 19],
    ["is half of the limit", 0, 10],
    ["was high five hours ago", 5, 10],
  ])("does not come while the number %s", (_case, back, count) => {
    expect(decide(hours(back, back, count), [surge(12, null)])).toEqual({
      kind: "none",
    });
  });

  test("does not come when two hours together reach half of the limit", () => {
    expect(decide(hours(3, 2, 5), [surge(12, null)])).toEqual({ kind: "none" });
  });

  test.each([
    ["fewer errors", 0, 9],
    ["errors only before the last six hours", 6, 30],
  ])("comes after six hours with %s", (_case, back, count) => {
    expect(decide(hours(back, back, count), [surge(12, null)])).toEqual({
      kind: "end",
    });
  });

  test("uses the limit that started the surge", () => {
    const counts = [...hours(169, 14, 10), ...hours(5, 0, 24)];

    expect(decide(counts, [surge(12, null, 100)])).toEqual({ kind: "end" });
  });

  // 急増の前の数日は0件で、境が20件に下がっている。終えると、次の回がすぐ始めてしまう。
  test("does not come while the same number would start a surge at once", () => {
    const counts = [...hours(141, 6, 300), ...hours(5, 0, 20)];

    expect([
      decide(counts, [surge(140, null, 200)]),
      decide(counts, [surge(140, 0, 200)]),
    ]).toEqual([{ kind: "none" }, { kind: "start", threshold: 20 }]);
  });

  test("comes at the usual number after more than seven days", () => {
    const counts = [...hours(170, 6, 300), ...hours(5, 0, 10)];

    expect(decide(counts, [surge(400, null, 100)])).toEqual({ kind: "end" });
  });

  test("comes even when the record is too short to know the usual number", () => {
    expect(decide([], [surge(12, null)], NOW)).toEqual({ kind: "end" });
  });
});
