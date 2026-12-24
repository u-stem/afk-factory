import { describe, expect, test } from "bun:test";

import { createQueryBackoff } from "@/server/application/query-backoff";

describe("createQueryBackoff", () => {
  test("holds no back-off at first", () => {
    expect(createQueryBackoff().untilMs()).toBe(0);
  });

  test("holds the time that was given", () => {
    const backoff = createQueryBackoff();

    backoff.set(1_000);

    expect(backoff.untilMs()).toBe(1_000);
  });

  test("replaces the time that was given before", () => {
    const backoff = createQueryBackoff();
    backoff.set(1_000);

    backoff.set(2_000);

    expect(backoff.untilMs()).toBe(2_000);
  });
});
