import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  applyOverflowAttributes,
  overflowsHorizontally,
  watchTableOverflow,
} from "@/client/lib/table-overflow";

// 属性を覚える箱の代わり。
function attributeBox() {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
    },
    removeAttribute: (name: string) => {
      attributes.delete(name);
    },
  };
}

describe("overflowsHorizontally", () => {
  test("is true when the content is wider than the box", () => {
    expect(overflowsHorizontally({ scrollWidth: 800, clientWidth: 600 })).toBe(
      true,
    );
  });

  test("is false when the content is as wide as the box", () => {
    expect(overflowsHorizontally({ scrollWidth: 600, clientWidth: 600 })).toBe(
      false,
    );
  });

  test("is false when the content is narrower than the box", () => {
    expect(overflowsHorizontally({ scrollWidth: 300, clientWidth: 600 })).toBe(
      false,
    );
  });
});

describe("applyOverflowAttributes", () => {
  test("gives an overflowing box the region, its name and the tab stop", () => {
    const box = attributeBox();

    applyOverflowAttributes(box, true);

    expect(Object.fromEntries(box.attributes)).toEqual({
      role: "region",
      "aria-label": "表",
      tabindex: "0",
    });
  });

  test("gives a box that does not overflow no attribute", () => {
    const box = attributeBox();

    applyOverflowAttributes(box, false);

    expect([...box.attributes]).toEqual([]);
  });

  test("takes the attributes off once the box stops overflowing", () => {
    const box = attributeBox();
    applyOverflowAttributes(box, true);

    applyOverflowAttributes(box, false);

    expect([...box.attributes]).toEqual([]);
  });
});

// 大きさが変わったことを知らせる関数を覚える、観察の代わり。
type FakeObserver = {
  readonly notify: () => void;
  readonly observed: unknown[];
  disconnected: boolean;
};

describe("watchTableOverflow", () => {
  let observers: FakeObserver[] = [];
  const original = Reflect.get(globalThis, "ResizeObserver");

  beforeEach(() => {
    observers = [];
    class FakeResizeObserver {
      private readonly state: FakeObserver;
      constructor(notify: () => void) {
        this.state = { notify, observed: [], disconnected: false };
        observers.push(this.state);
      }
      observe(target: unknown) {
        this.state.observed.push(target);
      }
      disconnect() {
        this.state.disconnected = true;
      }
    }
    Object.defineProperty(globalThis, "ResizeObserver", {
      value: FakeResizeObserver,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "ResizeObserver", {
      value: original,
      configurable: true,
      writable: true,
    });
  });

  // 箱の代わり。`div` の型を満たす必要があるので、型の述語で渡す。
  function isDiv(value: object): value is HTMLDivElement {
    return "scrollWidth" in value;
  }

  function boxOf(init: {
    scrollWidth: number;
    clientWidth: number;
    child: object | null;
  }) {
    const attributes = attributeBox();
    const box = {
      ...attributes,
      scrollWidth: init.scrollWidth,
      clientWidth: init.clientWidth,
      firstElementChild: init.child,
    };
    return { box, attributes: attributes.attributes };
  }

  function watch(init: Parameters<typeof boxOf>[0]) {
    const made = boxOf(init);
    const element = isDiv(made.box) ? made.box : null;
    const stop = watchTableOverflow(element);
    return { ...made, stop };
  }

  test("does nothing when the box goes away", () => {
    expect(watchTableOverflow(null)).toBeUndefined();
  });

  test("marks the box at once when it already overflows", () => {
    const { attributes } = watch({
      scrollWidth: 900,
      clientWidth: 600,
      child: {},
    });

    expect(attributes.get("role")).toBe("region");
  });

  test("leaves the box bare when it does not overflow", () => {
    const { attributes } = watch({
      scrollWidth: 300,
      clientWidth: 600,
      child: {},
    });

    expect([...attributes]).toEqual([]);
  });

  test("watches the box and the table in it", () => {
    const child = {};
    const { box } = watch({ scrollWidth: 300, clientWidth: 600, child });

    expect(observers[0]?.observed).toEqual([box, child]);
  });

  test("watches only the box when it has no table yet", () => {
    const { box } = watch({ scrollWidth: 300, clientWidth: 600, child: null });

    expect(observers[0]?.observed).toEqual([box]);
  });

  test("marks the box when it starts to overflow after a resize", () => {
    const { box, attributes } = watch({
      scrollWidth: 300,
      clientWidth: 600,
      child: {},
    });

    box.scrollWidth = 900;
    observers[0]?.notify();

    expect(attributes.get("tabindex")).toBe("0");
  });

  test("clears the marks when it stops overflowing after a resize", () => {
    const { box, attributes } = watch({
      scrollWidth: 900,
      clientWidth: 600,
      child: {},
    });

    box.scrollWidth = 300;
    observers[0]?.notify();

    expect([...attributes]).toEqual([]);
  });

  test("stops watching when the box goes away", () => {
    const { stop } = watch({ scrollWidth: 300, clientWidth: 600, child: {} });

    stop?.();

    expect(observers[0]?.disconnected).toBe(true);
  });
});
