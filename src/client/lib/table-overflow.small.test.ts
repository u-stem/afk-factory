import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  applyOverflowAttributes,
  overflowsHorizontally,
  watchOverflow,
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

  test("names an overflowing box after the caption of its table", () => {
    const box = attributeBox();

    applyOverflowAttributes(box, true, "caption-1");

    expect(Object.fromEntries(box.attributes)).toEqual({
      role: "region",
      "aria-labelledby": "caption-1",
      tabindex: "0",
    });
  });

  test("lets the caption replace a name set before", () => {
    const box = attributeBox();
    applyOverflowAttributes(box, true);

    applyOverflowAttributes(box, true, "caption-1");

    expect(box.attributes.has("aria-label")).toBe(false);
  });

  test("goes back to the plain name when the caption goes away", () => {
    const box = attributeBox();
    applyOverflowAttributes(box, true, "caption-1");

    applyOverflowAttributes(box, true);

    expect(box.attributes.has("aria-labelledby")).toBe(false);
  });

  test("takes the name off with the region once the box stops overflowing", () => {
    const box = attributeBox();
    applyOverflowAttributes(box, true, "caption-1");

    applyOverflowAttributes(box, false, "caption-1");

    expect([...box.attributes]).toEqual([]);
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
    captionId?: string;
  }) {
    const attributes = attributeBox();
    const box = {
      ...attributes,
      scrollWidth: init.scrollWidth,
      clientWidth: init.clientWidth,
      firstElementChild: init.child,
      // 表題を探す。`id` のない表題は、ないものとして扱う。
      querySelector: () =>
        init.captionId === undefined ? null : { id: init.captionId },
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

  test("names the box with the name it is given", () => {
    const { box, attributes } = boxOf({
      scrollWidth: 900,
      clientWidth: 600,
      child: null,
    });

    watchOverflow("図")(isDiv(box) ? box : null);

    expect(attributes.get("aria-label")).toBe("図");
  });

  test("names the box after the caption of its table", () => {
    const { attributes } = watch({
      scrollWidth: 900,
      clientWidth: 600,
      child: {},
      captionId: "caption-1",
    });

    expect(attributes.get("aria-labelledby")).toBe("caption-1");
  });

  test("names the box plainly when the caption has no id", () => {
    const { attributes } = watch({
      scrollWidth: 900,
      clientWidth: 600,
      child: {},
      captionId: "",
    });

    expect(attributes.get("aria-label")).toBe("表");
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
