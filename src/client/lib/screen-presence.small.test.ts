import { describe, expect, test } from "bun:test";

import {
  createPresenceReporter,
  PRESENCE_INTERVAL_MS,
} from "@/client/lib/screen-presence";

function setUp() {
  const state = { now: 1_000_000, inFront: true, reports: 0 };
  const touched = createPresenceReporter({
    now: () => state.now,
    inFront: () => state.inFront,
    report: () => {
      state.reports += 1;
    },
  });
  return { state, touched };
}

describe("the report that someone uses the screen", () => {
  test("is not sent before anyone touches the screen", () => {
    expect(setUp().state.reports).toBe(0);
  });

  test("is sent with the first touch", () => {
    const { state, touched } = setUp();
    touched();

    expect(state.reports).toBe(1);
  });

  test("is sent only once within the interval", () => {
    const { state, touched } = setUp();
    touched();
    state.now += PRESENCE_INTERVAL_MS - 1;
    touched();

    expect(state.reports).toBe(1);
  });

  test("is sent again after the interval", () => {
    const { state, touched } = setUp();
    touched();
    state.now += PRESENCE_INTERVAL_MS;
    touched();

    expect(state.reports).toBe(2);
  });

  test("is not sent from a screen behind another window", () => {
    const { state, touched } = setUp();
    state.inFront = false;
    touched();

    expect(state.reports).toBe(0);
  });

  test("is sent at once when the screen comes to the front", () => {
    const { state, touched } = setUp();
    state.inFront = false;
    touched();
    state.inFront = true;
    touched();

    expect(state.reports).toBe(1);
  });
});
