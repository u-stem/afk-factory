import { describe, expect, test } from "bun:test";

import { startBudget } from "@/cli/service/wait-budget";

// 待ちの予算。壁時計が飛んでも、1回の確かめに数える長さには、上限がある。

function clockAt(start: number) {
  let time = start;
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("startBudget", () => {
  test("is not exhausted before the total has passed", () => {
    const clock = clockAt(1000);
    const budget = startBudget(clock.now, 10_000, 5000);

    clock.advance(4000);

    expect(budget.exhausted()).toBe(false);
  });

  test("is exhausted once the total has passed in small steps", () => {
    const clock = clockAt(1000);
    const budget = startBudget(clock.now, 10_000, 5000);

    for (let step = 0; step < 10; step += 1) {
      clock.advance(1000);
      budget.exhausted();
    }

    expect(budget.exhausted()).toBe(true);
  });

  test("counts a jump of the clock as no more than one step", () => {
    const clock = clockAt(1000);
    const budget = startBudget(clock.now, 10_000, 5000);

    clock.advance(3_600_000);

    expect(budget.exhausted()).toBe(false);
  });

  test("is exhausted after enough jumps, each counted as one step", () => {
    const clock = clockAt(1000);
    const budget = startBudget(clock.now, 10_000, 5000);

    clock.advance(3_600_000);
    budget.exhausted();
    clock.advance(3_600_000);

    expect(budget.exhausted()).toBe(true);
  });

  test("does not count a clock that went back", () => {
    const clock = clockAt(1000);
    const budget = startBudget(clock.now, 10_000, 5000);

    clock.advance(-60_000);
    budget.exhausted();
    clock.advance(9000);

    expect(budget.exhausted()).toBe(false);
  });
});
