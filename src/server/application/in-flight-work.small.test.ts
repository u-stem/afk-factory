import { describe, expect, test } from "bun:test";

import { createInFlightWork } from "@/server/application/in-flight-work";

describe("createInFlightWork", () => {
  test("counts nothing at first", () => {
    expect(createInFlightWork().count()).toBe(0);
  });

  test("counts a piece of work that began", () => {
    const work = createInFlightWork();

    work.begin();

    expect(work.count()).toBe(1);
  });

  test("counts the pieces of work that began together", () => {
    const work = createInFlightWork();

    work.begin();
    work.begin();

    expect(work.count()).toBe(2);
  });

  test("stops counting a piece of work that ended", () => {
    const work = createInFlightWork();
    const end = work.begin();

    end();

    expect(work.count()).toBe(0);
  });

  test("counts the other piece of work after one ended", () => {
    const work = createInFlightWork();
    const first = work.begin();
    work.begin();

    first();

    expect(work.count()).toBe(1);
  });

  test("counts the end of a piece of work once when it is called twice", () => {
    const work = createInFlightWork();
    const first = work.begin();
    work.begin();

    first();
    first();

    expect(work.count()).toBe(1);
  });
});
