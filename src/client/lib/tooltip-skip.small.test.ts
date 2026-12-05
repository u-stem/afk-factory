import { describe, expect, test } from "bun:test";

import { createTooltipSkip } from "@/client/lib/tooltip-skip";

// 予約した処理を、手で進める時計。
function fakeClock() {
  let pending: (() => void) | undefined;
  return {
    schedule: (callback: () => void) => {
      pending = callback;
      return () => {
        pending = undefined;
      };
    },
    fire: () => {
      const callback = pending;
      pending = undefined;
      callback?.();
    },
  };
}

describe("createTooltipSkip", () => {
  test("waits before anything has been shown", () => {
    const skip = createTooltipSkip(fakeClock().schedule);

    expect(skip.skips()).toBe(false);
  });

  test("skips the wait while a tooltip is shown", () => {
    const skip = createTooltipSkip(fakeClock().schedule);

    skip.shown("a");

    expect(skip.skips()).toBe(true);
  });

  test("keeps skipping for a moment after the last one hides", () => {
    const skip = createTooltipSkip(fakeClock().schedule);
    skip.shown("a");

    skip.hidden("a");

    expect(skip.skips()).toBe(true);
  });

  test("waits again once that moment has passed", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");
    skip.hidden("a");

    clock.fire();

    expect(skip.skips()).toBe(false);
  });

  test("keeps skipping while another tooltip is still shown", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");
    skip.shown("b");

    skip.hidden("a");
    clock.fire();

    expect(skip.skips()).toBe(true);
  });

  test("cancels the end of the moment when a tooltip shows again", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");
    skip.hidden("a");

    skip.shown("b");
    clock.fire();

    expect(skip.skips()).toBe(true);
  });

  test("ignores hiding a tooltip that was not shown", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);

    skip.hidden("a");
    clock.fire();

    expect(skip.skips()).toBe(false);
  });

  test("tells listeners when it starts skipping", () => {
    const skip = createTooltipSkip(fakeClock().schedule);
    let calls = 0;
    skip.subscribe(() => {
      calls += 1;
    });

    skip.shown("a");

    expect(calls).toBe(1);
  });

  test("tells listeners when it stops skipping", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");
    skip.hidden("a");
    let calls = 0;
    skip.subscribe(() => {
      calls += 1;
    });

    clock.fire();

    expect(calls).toBe(1);
  });

  test("does not tell listeners when nothing changes", () => {
    const skip = createTooltipSkip(fakeClock().schedule);
    skip.shown("a");
    let calls = 0;
    skip.subscribe(() => {
      calls += 1;
    });

    skip.shown("b");

    expect(calls).toBe(0);
  });
});

describe("createTooltipSkip subscribe", () => {
  test("stops telling a listener after it unsubscribes", () => {
    const skip = createTooltipSkip(fakeClock().schedule);
    let calls = 0;
    const unsubscribe = skip.subscribe(() => {
      calls += 1;
    });

    unsubscribe();
    skip.shown("a");

    expect(calls).toBe(0);
  });
});
