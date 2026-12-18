import { describe, expect, test } from "bun:test";

import { createFactoryHold } from "@/server/application/factory-hold";

const START = new Date("2026-12-18T09:00:00.000Z");

// 進められる時計。
function build() {
  let nowMs = START.getTime();
  const hold = createFactoryHold({ clock: { now: () => new Date(nowMs) } });
  return {
    hold,
    advance: (seconds: number) => {
      nowMs += seconds * 1000;
    },
  };
}

describe("createFactoryHold", () => {
  test("holds nothing at first", () => {
    const { hold } = build();

    expect(hold.active()).toBe(false);
  });

  test("returns the deadline that it set", () => {
    const { hold } = build();

    expect(hold.set(60)).toBe(START.getTime() + 60_000);
  });

  test("holds until the deadline", () => {
    const { hold, advance } = build();
    hold.set(60);

    advance(59);

    expect(hold.active()).toBe(true);
  });

  test("lets go by itself at the deadline", () => {
    const { hold, advance } = build();
    hold.set(60);

    advance(60);

    expect(hold.active()).toBe(false);
  });

  test("reports no deadline after it lets go", () => {
    const { hold, advance } = build();
    hold.set(60);

    advance(61);

    expect(hold.untilMs()).toBeNull();
  });

  test("reports the deadline while it holds", () => {
    const { hold } = build();
    hold.set(60);

    expect(hold.untilMs()).toBe(START.getTime() + 60_000);
  });

  test("moves the deadline to the given length from now when set again", () => {
    const { hold, advance } = build();
    hold.set(60);
    advance(50);

    hold.set(60);

    expect(hold.untilMs()).toBe(START.getTime() + 110_000);
  });

  test("lets go when cleared", () => {
    const { hold } = build();
    hold.set(60);

    hold.clear();

    expect(hold.active()).toBe(false);
  });

  test("does nothing when cleared without a hold", () => {
    const { hold } = build();

    hold.clear();

    expect(hold.untilMs()).toBeNull();
  });
});
