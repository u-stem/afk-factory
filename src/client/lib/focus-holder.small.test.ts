import { describe, expect, test } from "bun:test";

import { cannotHoldFocus } from "@/client/lib/focus-holder";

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
  ])("reports focus as lost (%s)", (_case, element) => {
    expect(cannotHoldFocus(element, body)).toBe(true);
  });
});
