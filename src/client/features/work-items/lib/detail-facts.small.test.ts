import { expect, test } from "bun:test";

import { showsDecisionBar } from "@/client/features/work-items/lib/detail-facts";

test.each([
  ["runs", {}, null, true],
  ["runs", undefined, {}, true],
  ["runs", undefined, null, false],
  ["description", {}, {}, false],
] as const)(
  "tells whether something is decided on the tab (%s, %p, %p)",
  (tab, gate, ciFiles, expected) => {
    expect(showsDecisionBar(tab, gate, ciFiles)).toBe(expected);
  },
);
