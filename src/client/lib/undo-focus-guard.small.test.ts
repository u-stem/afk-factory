import { describe, expect, test } from "bun:test";

import { mayPullFocusBack } from "@/client/lib/undo-focus-guard";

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
