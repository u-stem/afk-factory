import { describe, expect, test } from "bun:test";

import { createFactoryAnswers } from "@/client/features/factory/lib/factory-answers";

// 呼ぶたびに、並べた時刻を1つずつ返す時計。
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
      failures: 0,
      failingSince: null,
    });
  });

  test("remembers the time of an answer", () => {
    const answers = answersAt([1000]);

    answers.answered();

    expect(answers.snapshot()).toEqual({
      answeredAt: 1000,
      failures: 0,
      failingSince: null,
    });
  });

  test("remembers a failure with the time it began, and keeps the time of the last answer", () => {
    const answers = answersAt([1000, 2000]);
    answers.answered();

    answers.failed();

    expect(answers.snapshot()).toEqual({
      answeredAt: 1000,
      failures: 1,
      failingSince: 2000,
    });
  });

  test("counts the failures in a row, and keeps the time of the first", () => {
    const answers = answersAt([1000, 2000, 3000]);
    answers.answered();
    answers.failed();

    answers.failed();

    expect(answers.snapshot()).toEqual({
      answeredAt: 1000,
      failures: 2,
      failingSince: 2000,
    });
  });

  test("forgets the failures at the next answer", () => {
    const answers = answersAt([1000, 2000, 3000]);
    answers.answered();
    answers.failed();

    answers.answered();

    expect(answers.snapshot()).toEqual({
      answeredAt: 3000,
      failures: 0,
      failingSince: null,
    });
  });

  test("begins a new run of failures after an answer", () => {
    const answers = answersAt([1000, 2000, 3000, 4000]);
    answers.answered();
    answers.failed();
    answers.answered();

    answers.failed();

    expect(answers.snapshot().failingSince).toBe(4000);
  });

  test("tells the listeners at every answer and every failure", () => {
    const answers = answersAt([1000]);
    let calls = 0;
    answers.subscribe(() => {
      calls += 1;
    });

    answers.answered();
    answers.failed();
    answers.failed();

    expect(calls).toBe(3);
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
