import { describe, expect, test } from "bun:test";

import { createFactoryHold } from "@/server/application/factory-hold";
import { createSetFactoryHold } from "@/server/application/set-factory-hold";

const NOW = new Date("2026-12-18T09:00:00.000Z");

function build() {
  const hold = createFactoryHold({ clock: { now: () => NOW } });
  const calls = { mayStart: 0 };
  const set = createSetFactoryHold({
    hold,
    onMayStart: () => {
      calls.mayStart += 1;
    },
  });
  return { hold, set, calls };
}

describe("createSetFactoryHold", () => {
  test("holds until the given seconds from now", () => {
    const { hold, set } = build();

    set(90);

    expect(hold.untilMs()).toBe(NOW.getTime() + 90_000);
  });

  test("moves the deadline when it is set again", () => {
    const { hold, set } = build();
    set(90);

    set(30);

    expect(hold.untilMs()).toBe(NOW.getTime() + 30_000);
  });

  test("returns the deadline", () => {
    const { set } = build();

    expect(set(90)).toBe(NOW.getTime() + 90_000);
  });

  test("asks for a check of the start once", () => {
    const { set, calls } = build();

    set(90);

    expect(calls.mayStart).toBe(1);
  });
});
