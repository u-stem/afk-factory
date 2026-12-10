import { describe, expect, test } from "bun:test";

import {
  followsViewport,
  isScrollbarPress,
  isScrollKey,
  nextPin,
  type Pin,
  type PinEvent,
} from "@/client/lib/scroll-pin";

// 3つの段と5つの出来事の、すべての組み合わせ。
const TRANSITIONS: readonly (readonly [Pin, PinEvent, Pin])[] = [
  ["none", "jump", "moving"],
  ["none", "scroll", "none"],
  ["none", "scrollend", "none"],
  ["none", "timeout", "none"],
  ["none", "user-input", "none"],
  ["moving", "jump", "moving"],
  ["moving", "scroll", "moving"],
  ["moving", "scrollend", "holding"],
  ["moving", "timeout", "holding"],
  ["moving", "user-input", "none"],
  ["holding", "jump", "moving"],
  ["holding", "scroll", "none"],
  ["holding", "scrollend", "holding"],
  ["holding", "timeout", "holding"],
  ["holding", "user-input", "none"],
];

function run(events: readonly PinEvent[]): Pin {
  return events.reduce<Pin>(nextPin, "none");
}

describe("nextPin", () => {
  test.each(TRANSITIONS)("from %s on %s goes to %s", (pin, event, expected) => {
    expect(nextPin(pin, event)).toBe(expected);
  });

  test("covers every pair of a state and an event", () => {
    expect(TRANSITIONS).toHaveLength(3 * 5);
  });

  test("keeps the pin through the scrolls of a jump until it stops", () => {
    expect(run(["jump", "scroll", "scroll", "scroll", "scrollend"])).toBe(
      "holding",
    );
  });

  test("lets go of the pin at the first scroll after the jump has ended", () => {
    expect(run(["jump", "scroll", "scrollend", "scroll"])).toBe("none");
  });

  test("lets go of the pin when the person takes over during the jump", () => {
    expect(run(["jump", "scroll", "user-input", "scroll"])).toBe("none");
  });

  test("holds the pin when the jump ends by the timeout without any scroll", () => {
    expect(run(["jump", "timeout"])).toBe("holding");
  });

  test("ignores the end of a scroll that the person had already taken over", () => {
    expect(run(["jump", "user-input", "scrollend"])).toBe("none");
  });
});

describe("followsViewport", () => {
  test.each([
    ["none", true],
    ["moving", false],
    ["holding", false],
  ] as const)("is decided by the pin %s", (pin, expected) => {
    expect(followsViewport(pin)).toBe(expected);
  });
});

describe("isScrollKey", () => {
  test.each(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "])(
    "scrolls the page with %p",
    (key) => {
      expect(isScrollKey(key, false)).toBe(true);
    },
  );

  test.each(["a", "Enter", "Tab", "Escape", "ArrowLeft", "Shift"])(
    "does not scroll the page with %p",
    (key) => {
      expect(isScrollKey(key, false)).toBe(false);
    },
  );

  test.each(["ArrowDown", " ", "End"])(
    "does not scroll the page with %p inside a text field",
    (key) => {
      expect(isScrollKey(key, true)).toBe(false);
    },
  );
});

describe("isScrollbarPress", () => {
  const VIEWPORT = { width: 1265, height: 800 };

  test("is true in the gutter of the vertical scrollbar", () => {
    expect(isScrollbarPress({ x: 1270, y: 300 }, VIEWPORT)).toBe(true);
  });

  test("is true in the gutter of the horizontal scrollbar", () => {
    expect(isScrollbarPress({ x: 300, y: 805 }, VIEWPORT)).toBe(true);
  });

  test("is false inside the page", () => {
    expect(isScrollbarPress({ x: 300, y: 300 }, VIEWPORT)).toBe(false);
  });

  test("is false at the last pixel of the page", () => {
    expect(isScrollbarPress({ x: 1264, y: 799 }, VIEWPORT)).toBe(false);
  });

  test("is true at the first pixel of the gutter", () => {
    expect(isScrollbarPress({ x: 1265, y: 0 }, VIEWPORT)).toBe(true);
  });
});
