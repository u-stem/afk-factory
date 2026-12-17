import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { unsettledReport, untilStable, WAIT_FOR_STABLE } from "./settle";

// 1フレームごとに16ミリ秒進む、偽の時計と、次のフレームまで待つ関数。
function frames() {
  let time = 0;
  return {
    now: () => time,
    nextFrame: async () => {
      time += 16;
    },
  };
}

describe("untilStable", () => {
  test("returns true when the sample never changes", async () => {
    const { now, nextFrame } = frames();

    expect(await untilStable(() => "a", nextFrame, now, 300, 8, 5000)).toBe(
      true,
    );
  });

  test("waits for the quiet time, not just the number of frames", async () => {
    const { now, nextFrame } = frames();
    await untilStable(() => "a", nextFrame, now, 300, 2, 5000);

    expect(now()).toBeGreaterThanOrEqual(300);
  });

  test("waits for the number of quiet frames, not just the time", async () => {
    const { now, nextFrame } = frames();
    let waited = 0;
    await untilStable(
      () => "a",
      async () => {
        waited += 1;
        await nextFrame();
      },
      now,
      0,
      8,
      5000,
    );

    expect(waited).toBe(8);
  });

  test("starts counting again when the sample changes", async () => {
    const { now, nextFrame } = frames();
    // 20回目までの標本は毎回変わり、その後は変わらない。
    let calls = 0;
    const sample = () => String(Math.min(calls++, 20));
    await untilStable(sample, nextFrame, now, 300, 8, 5000);

    expect(calls).toBeGreaterThanOrEqual(20 + 8);
  });

  test("returns false when the sample keeps changing until the limit", async () => {
    const { now, nextFrame } = frames();
    let calls = 0;

    expect(
      await untilStable(() => String(calls++), nextFrame, now, 300, 8, 1000),
    ).toBe(false);
  });
});

describe("WAIT_FOR_STABLE", () => {
  test("is a script the page can parse", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });

    expect(() => transpiler.transformSync(WAIT_FOR_STABLE)).not.toThrow();
  });

  // ページの代わりに、矩形を動かせる偽の `document` で、式を動かす。
  describe("evaluated on a page with one box", () => {
    class FakeElement {
      constructor(
        public left: number,
        private readonly children: FakeElement[] = [],
      ) {}
      getBoundingClientRect() {
        return { left: this.left, top: 0, width: 10, height: 10 };
      }
      contains(other: unknown) {
        return other === this || this.children.some((child) => child === other);
      }
    }
    class FakeKeyframeEffect {
      constructor(
        public target: FakeElement,
        private readonly iterations: number,
      ) {}
      getComputedTiming() {
        return { iterations: this.iterations };
      }
    }

    // 回数のたびに箱が動く。`moveUntil` 回目の標本までは動き、その後は止まる。
    function run(options: { moveUntil: number; loopTarget?: FakeElement }) {
      const box = new FakeElement(0);
      const { loopTarget } = options;
      let frame = 0;
      const elements = loopTarget === undefined ? [box] : [box, loopTarget];
      const context = {
        window: { scrollX: 0, scrollY: 0 },
        document: {
          body: { querySelectorAll: () => elements },
          getAnimations: () =>
            loopTarget === undefined
              ? []
              : [{ effect: new FakeKeyframeEffect(loopTarget, Infinity) }],
        },
        KeyframeEffect: FakeKeyframeEffect,
        Element: FakeElement,
        getComputedStyle: () => ({ opacity: "1" }),
        requestAnimationFrame: (callback: () => void) => {
          frame += 1;
          if (frame <= options.moveUntil) box.left += 1;
          // 回り続ける動きの要素は、毎フレーム動く。
          if (loopTarget !== undefined) loopTarget.left += 1;
          callback();
        },
        performance: { now: () => frame * 16 },
      };
      return runInNewContext(WAIT_FOR_STABLE, context);
    }

    test("resolves true once the box stops moving", async () => {
      expect(await run({ moveUntil: 10 })).toBe(true);
    });

    test("resolves false when the box keeps moving", async () => {
      expect(await run({ moveUntil: Infinity })).toBe(false);
    });

    test("ignores a box that moves forever by a looping animation", async () => {
      const spinner = new FakeElement(0);

      expect(await run({ moveUntil: 3, loopTarget: spinner })).toBe(true);
    });
  });
});

describe("unsettledReport", () => {
  test("returns nothing when every image settled", () => {
    expect(unsettledReport([], 668)).toBeUndefined();
  });

  test("tells how many of the images did not settle", () => {
    expect(unsettledReport(["a", "b"], 668)?.split("\n")[0]).toBe(
      "2 of 668 images did not settle within 5000 ms; they may show an animation midway:",
    );
  });

  test("lists the names, one per line", () => {
    expect(unsettledReport(["a", "b"], 668)?.split("\n").slice(1)).toEqual([
      "  a",
      "  b",
    ]);
  });
});
