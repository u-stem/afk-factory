import { describe, expect, test } from "bun:test";

import type { Clock } from "@/server/application/ports/clock";
import { createTickSchedule } from "@/server/application/tick-schedule";

const INTERVAL_MS = 5 * 60 * 1000;

// 時刻を、テストが進められる偽物。
function clockAt(start: string): Clock & { set(value: string): void } {
  let current = new Date(start);
  return {
    now: () => current,
    set(value) {
      current = new Date(value);
    },
  };
}

describe("createTickSchedule", () => {
  test("knows no next time before the first tick", () => {
    const schedule = createTickSchedule({
      intervalMs: INTERVAL_MS,
      clock: clockAt("2026-12-09T09:00:00.000Z"),
    });

    expect(schedule.nextAtMs()).toBeNull();
  });

  test("expects the next tick one interval after a tick", () => {
    const schedule = createTickSchedule({
      intervalMs: INTERVAL_MS,
      clock: clockAt("2026-12-09T09:00:00.000Z"),
    });

    schedule.tick();

    expect(schedule.nextAtMs()).toBe(Date.parse("2026-12-09T09:05:00.000Z"));
  });

  test("moves the next time when the following tick comes", () => {
    const clock = clockAt("2026-12-09T09:00:00.000Z");
    const schedule = createTickSchedule({ intervalMs: INTERVAL_MS, clock });
    schedule.tick();

    clock.set("2026-12-09T09:05:00.000Z");
    schedule.tick();

    expect(schedule.nextAtMs()).toBe(Date.parse("2026-12-09T09:10:00.000Z"));
  });

  test("keeps the next time until the following tick comes", () => {
    const clock = clockAt("2026-12-09T09:00:00.000Z");
    const schedule = createTickSchedule({ intervalMs: INTERVAL_MS, clock });
    schedule.tick();

    clock.set("2026-12-09T09:03:00.000Z");

    expect(schedule.nextAtMs()).toBe(Date.parse("2026-12-09T09:05:00.000Z"));
  });
});
