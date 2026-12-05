import { describe, expect, test } from "bun:test";

import { createTooltipSkip } from "@/client/lib/tooltip-skip";

// 予約した処理を、手で進める時計。予約と取り消しを、すべて覚える。
function fakeClock() {
  const pending = new Set<() => void>();
  let scheduled = 0;
  let canceled = 0;
  return {
    schedule: (callback: () => void) => {
      scheduled += 1;
      pending.add(callback);
      return () => {
        canceled += 1;
        pending.delete(callback);
      };
    },
    // 予約されて取り消されていない処理を、すべて呼ぶ。
    fire: () => {
      const callbacks = [...pending];
      pending.clear();
      for (const callback of callbacks) callback();
    },
    scheduled: () => scheduled,
    canceled: () => canceled,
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

  test("starts the moment only once when the same tooltip hides twice", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");
    skip.hidden("a");

    skip.hidden("a");

    expect(clock.scheduled()).toBe(1);
  });

  test("starts no moment when a tooltip that was not shown hides", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);

    skip.hidden("a");

    expect(clock.scheduled()).toBe(0);
  });

  test("cancels the pending end when a tooltip shows again", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");
    skip.hidden("a");

    skip.shown("b");

    expect(clock.canceled()).toBe(1);
  });

  test("stops skipping at once when the last one hides without the moment", () => {
    const skip = createTooltipSkip(fakeClock().schedule);
    skip.shown("a");

    skip.hidden("a", { startWindow: false });

    expect(skip.skips()).toBe(false);
  });

  test("starts no moment when the last one hides without it", () => {
    const clock = fakeClock();
    const skip = createTooltipSkip(clock.schedule);
    skip.shown("a");

    skip.hidden("a", { startWindow: false });

    expect(clock.scheduled()).toBe(0);
  });

  test("keeps skipping when one hides without the moment while another is shown", () => {
    const skip = createTooltipSkip(fakeClock().schedule);
    skip.shown("a");
    skip.shown("b");

    skip.hidden("a", { startWindow: false });

    expect(skip.skips()).toBe(true);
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
