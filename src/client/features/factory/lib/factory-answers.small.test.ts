import { describe, expect, test } from "bun:test";

import { createFactoryAnswers } from "@/client/features/factory/lib/factory-answers";

function answersAt(times: number[]) {
  let index = 0;
  return createFactoryAnswers(
    () => times[Math.min(index++, times.length - 1)] ?? 0,
  );
}

describe("createFactoryAnswers", () => {
  test("starts without an answer", () => {
    expect(answersAt([1]).snapshot()).toEqual({
      answeredAt: null,
      failing: false,
    });
  });

  test("remembers the time of an answer", () => {
    const answers = answersAt([1000]);

    answers.answered();

    expect(answers.snapshot()).toEqual({ answeredAt: 1000, failing: false });
  });

  test("remembers a failure and keeps the time of the last answer", () => {
    const answers = answersAt([1000]);
    answers.answered();

    answers.failed();

    expect(answers.snapshot()).toEqual({ answeredAt: 1000, failing: true });
  });

  test("forgets the failure at the next answer", () => {
    const answers = answersAt([1000, 2000]);
    answers.answered();
    answers.failed();

    answers.answered();

    expect(answers.snapshot()).toEqual({ answeredAt: 2000, failing: false });
  });

  test("keeps the same snapshot while nothing changed", () => {
    const answers = answersAt([1000]);
    answers.failed();
    const before = answers.snapshot();

    answers.failed();

    expect(answers.snapshot()).toBe(before);
  });

  test("tells the listeners when it changed", () => {
    const answers = answersAt([1000]);
    let calls = 0;
    answers.subscribe(() => {
      calls += 1;
    });

    answers.answered();

    expect(calls).toBe(1);
  });

  test("does not tell the listeners when nothing changed", () => {
    const answers = answersAt([1000]);
    answers.failed();
    let calls = 0;
    answers.subscribe(() => {
      calls += 1;
    });

    answers.failed();

    expect(calls).toBe(0);
  });

  test("stops telling a listener that left", () => {
    const answers = answersAt([1000]);
    let calls = 0;
    const leave = answers.subscribe(() => {
      calls += 1;
    });
    leave();

    answers.answered();

    expect(calls).toBe(0);
  });
});
