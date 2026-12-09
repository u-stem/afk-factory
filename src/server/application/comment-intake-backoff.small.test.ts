import { describe, expect, test } from "bun:test";

import { createCommentIntakeBackoff } from "@/server/application/comment-intake-backoff";

describe("createCommentIntakeBackoff", () => {
  test("holds no back-off at first", () => {
    expect(createCommentIntakeBackoff().untilMs()).toBe(0);
  });

  test("holds the time that was given", () => {
    const backoff = createCommentIntakeBackoff();

    backoff.set(1_000);

    expect(backoff.untilMs()).toBe(1_000);
  });

  test("replaces the time that was given before", () => {
    const backoff = createCommentIntakeBackoff();
    backoff.set(1_000);

    backoff.set(2_000);

    expect(backoff.untilMs()).toBe(2_000);
  });
});
