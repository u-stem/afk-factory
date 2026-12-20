import { describe, expect, test } from "bun:test";

import {
  ACTIVITY_WINDOW_MS,
  createActivityTracker,
  isLookingAtPage,
} from "@/client/lib/notification-activity";

function setUp(startMs = 1_000_000) {
  const clock = { now: startMs };
  const tracker = createActivityTracker({
    now: () => clock.now,
    windowMs: ACTIVITY_WINDOW_MS,
  });
  return { clock, tracker };
}

describe("createActivityTracker", () => {
  test("counts the moment it was created as activity", () => {
    const { tracker } = setUp();

    expect(tracker.isActive()).toBe(true);
  });

  test("is still active just before the window ends", () => {
    const { clock, tracker } = setUp();

    clock.now += ACTIVITY_WINDOW_MS - 1;

    expect(tracker.isActive()).toBe(true);
  });

  test("is not active once the window has passed", () => {
    const { clock, tracker } = setUp();

    clock.now += ACTIVITY_WINDOW_MS;

    expect(tracker.isActive()).toBe(false);
  });

  test("is active again after input", () => {
    const { clock, tracker } = setUp();
    clock.now += ACTIVITY_WINDOW_MS * 2;

    tracker.record();

    expect(tracker.isActive()).toBe(true);
  });

  test("is not active after the record was forgotten", () => {
    const { tracker } = setUp();

    tracker.forget();

    expect(tracker.isActive()).toBe(false);
  });

  test("is active again after input that follows forgetting", () => {
    const { tracker } = setUp();
    tracker.forget();

    tracker.record();

    expect(tracker.isActive()).toBe(true);
  });

  test("starts the window again from the last input", () => {
    const { clock, tracker } = setUp();
    clock.now += ACTIVITY_WINDOW_MS - 1;
    tracker.record();

    clock.now += ACTIVITY_WINDOW_MS - 1;

    expect(tracker.isActive()).toBe(true);
  });
});

describe("isLookingAtPage", () => {
  test("is true when the page is visible, focused and was used a moment ago", () => {
    expect(
      isLookingAtPage({
        visible: true,
        focused: true,
        active: true,
        away: false,
      }),
    ).toBe(true);
  });

  test.each([
    ["hidden", { visible: false, focused: true, active: true, away: false }],
    [
      "without focus",
      { visible: true, focused: false, active: true, away: false },
    ],
    [
      "left alone in front",
      { visible: true, focused: true, active: false, away: false },
    ],
    [
      "covered by the veil of an away",
      { visible: true, focused: true, active: true, away: true },
    ],
  ])("is false when the page is %s", (_case, state) => {
    expect(isLookingAtPage(state)).toBe(false);
  });
});
