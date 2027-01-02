import { expect, test } from "bun:test";

import {
  acceptsActionClick,
  ACTION_ARRIVAL_GUARD_MS,
} from "@/client/lib/action-click";

test.each([
  ["a keyboard press right after the swap", 0, 0, true],
  ["the second click of a double-click", 2, Infinity, false],
  [
    "a pointer click right after the swap",
    1,
    ACTION_ARRIVAL_GUARD_MS - 1,
    false,
  ],
  ["a pointer click after the guard", 1, ACTION_ARRIVAL_GUARD_MS, true],
  [
    "a pointer click on a button there since the page opened",
    1,
    Infinity,
    true,
  ],
] as const)(
  "accepts or refuses the press (%s)",
  (_, detail, sinceArrivalMs, expected) => {
    expect(acceptsActionClick(detail, sinceArrivalMs)).toBe(expected);
  },
);
