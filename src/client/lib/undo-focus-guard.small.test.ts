import { describe, expect, test } from "bun:test";

import {
  decideRestoredFocus,
  mayPullFocusBack,
} from "@/client/lib/undo-focus-guard";

// DOM の要素の代わり。祖先は探しても見つからない。
function fakeElement({ isConnected = true }: { isConnected?: boolean } = {}) {
  return { isConnected, closest: () => null };
}

type Fake = ReturnType<typeof fakeElement>;

const body = fakeElement();
const heading = fakeElement();
const elsewhere = fakeElement();

describe("mayPullFocusBack", () => {
  test.each<[string, Fake | null]>([
    ["nothing focused", null],
    ["focus on the body", body],
    ["focused element removed", fakeElement({ isConnected: false })],
    ["focus on the main heading", heading],
  ])("lets the restored element take focus (%s)", (_case, active) => {
    const allowed = mayPullFocusBack(active, heading, body);

    expect(allowed).toBe(true);
  });

  test.each<[string, Fake | null]>([
    ["heading present", heading],
    ["no heading yet", null],
  ])("keeps focus the user moved elsewhere (%s)", (_case, mainHeading) => {
    const allowed = mayPullFocusBack(elsewhere, mainHeading, body);

    expect(allowed).toBe(false);
  });
});

describe("decideRestoredFocus", () => {
  test.each<[string, boolean, boolean]>([
    ["focus lost or on the heading", true, false],
    ["focus still where undo left it", false, true],
  ])(
    "moves focus to the restored element once it appears (%s)",
    (_case, lostOrOnHeading, untouched) => {
      const step = decideRestoredFocus({
        lostOrOnHeading,
        untouched,
        found: true,
        framesLeft: 60,
      });

      expect(step).toBe("focus");
    },
  );

  test("keeps looking while frames are left", () => {
    const step = decideRestoredFocus({
      lostOrOnHeading: true,
      untouched: false,
      found: false,
      framesLeft: 2,
    });

    expect(step).toBe("wait");
  });

  test("moves focus to the main heading when the element never appears", () => {
    const step = decideRestoredFocus({
      lostOrOnHeading: true,
      untouched: false,
      found: false,
      framesLeft: 1,
    });

    expect(step).toBe("heading");
  });

  test.each<[string, boolean, boolean, boolean, number]>([
    ["moved elsewhere while waiting", false, false, true, 60],
    ["still where undo left it when time runs out", false, true, false, 1],
  ])(
    "leaves focus where it is (%s)",
    (_case, lostOrOnHeading, untouched, found, framesLeft) => {
      const step = decideRestoredFocus({
        lostOrOnHeading,
        untouched,
        found,
        framesLeft,
      });

      expect(step).toBe("leave");
    },
  );
});
