import { describe, expect, test } from "bun:test";

import { createInFlightWork } from "@/server/application/in-flight-work";

describe("createInFlightWork", () => {
  test("counts nothing at first", () => {
    expect(createInFlightWork().count()).toBe(0);
  });

  test("counts a judgement that began", () => {
    const judgements = createInFlightWork();

    judgements.begin();

    expect(judgements.count()).toBe(1);
  });

  test("counts the judgements that began together", () => {
    const judgements = createInFlightWork();

    judgements.begin();
    judgements.begin();

    expect(judgements.count()).toBe(2);
  });

  test("stops counting a judgement that ended", () => {
    const judgements = createInFlightWork();
    const end = judgements.begin();

    end();

    expect(judgements.count()).toBe(0);
  });

  test("counts the other judgement after one ended", () => {
    const judgements = createInFlightWork();
    const first = judgements.begin();
    judgements.begin();

    first();

    expect(judgements.count()).toBe(1);
  });

  test("counts the end of a judgement once when it is called twice", () => {
    const judgements = createInFlightWork();
    const first = judgements.begin();
    judgements.begin();

    first();
    first();

    expect(judgements.count()).toBe(1);
  });
});
