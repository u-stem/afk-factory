import { describe, expect, test } from "bun:test";

import {
  cannotHoldFocus,
  firstHoldingCandidate,
} from "@/client/lib/focus-holder";

// DOM の要素の代わり。`ancestors` に書いたセレクターにだけ、祖先が見つかる。
function fakeElement({
  isConnected = true,
  ancestors = [],
}: {
  isConnected?: boolean;
  ancestors?: readonly string[];
} = {}) {
  return {
    isConnected,
    closest: (selectors: string) => (ancestors.includes(selectors) ? {} : null),
  };
}

const body = fakeElement();

describe("cannotHoldFocus", () => {
  test("keeps an element that is usable", () => {
    expect(cannotHoldFocus(fakeElement(), body)).toBe(false);
  });

  test.each<[string, ReturnType<typeof fakeElement> | null]>([
    ["nothing", null],
    ["the body", body],
    ["detached", fakeElement({ isConnected: false })],
    ["inside an inert ancestor", fakeElement({ ancestors: ["[inert]"] })],
    [
      "inside a closing dialog",
      fakeElement({ ancestors: ['[role="dialog"][data-state="closed"]'] }),
    ],
    [
      "inside a leaving element",
      fakeElement({ ancestors: ["[data-leaving]"] }),
    ],
  ])("reports focus as lost (%s)", (_case, element) => {
    expect(cannotHoldFocus(element, body)).toBe(true);
  });
});

describe("firstHoldingCandidate", () => {
  test("skips the elements that are leaving", () => {
    const leaving = fakeElement({ ancestors: ["[data-leaving]"] });
    const current = fakeElement();

    expect(firstHoldingCandidate([leaving, current], body)).toBe(current);
  });

  test("keeps the order of the document", () => {
    const first = fakeElement();
    const second = fakeElement();

    expect(firstHoldingCandidate([first, second], body)).toBe(first);
  });

  test("returns nothing when no element can hold focus", () => {
    const detached = fakeElement({ isConnected: false });

    expect(firstHoldingCandidate([detached], body)).toBeUndefined();
  });
});
