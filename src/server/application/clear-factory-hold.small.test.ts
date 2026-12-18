import { describe, expect, test } from "bun:test";

import { createClearFactoryHold } from "@/server/application/clear-factory-hold";
import { createFactoryHold } from "@/server/application/factory-hold";

const NOW = new Date("2026-12-18T09:00:00.000Z");

function build() {
  const hold = createFactoryHold({ clock: { now: () => NOW } });
  const calls = { mayStart: 0 };
  const clear = createClearFactoryHold({
    hold,
    onMayStart: () => {
      calls.mayStart += 1;
    },
  });
  return { hold, clear, calls };
}

describe("createClearFactoryHold", () => {
  test("lets go of the hold", () => {
    const { hold, clear } = build();
    hold.set(90);

    clear();

    expect(hold.active()).toBe(false);
  });

  test("does nothing harmful without a hold", () => {
    const { hold, clear } = build();

    clear();

    expect(hold.untilMs()).toBeNull();
  });

  test("asks for a check of the start so that waiting work starts at once", () => {
    const { clear, calls } = build();

    clear();

    expect(calls.mayStart).toBe(1);
  });
});
