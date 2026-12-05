import { describe, expect, test } from "bun:test";

import { tooltipOpenBlocked } from "@/client/lib/tooltip-open";

describe("tooltipOpenBlocked", () => {
  test.each([
    ["pointer", "pointer", undefined, 0],
    ["focus by tab", "focus", "Tab", 0],
    ["focus not by tab", "focus", "Escape", 0],
  ] as const)(
    "blocks every open while the tooltip is turned off (%s)",
    (_case, cause, lastKey, elapsedMs) => {
      expect(
        tooltipOpenBlocked({ enabled: false, cause, lastKey, elapsedMs }),
      ).toBe(true);
    },
  );

  test("lets the pointer open a turned-on tooltip", () => {
    expect(
      tooltipOpenBlocked({
        enabled: true,
        cause: "pointer",
        lastKey: undefined,
        elapsedMs: 0,
      }),
    ).toBe(false);
  });

  test.each([
    ["another key", "Escape", 0],
    ["no key yet", undefined, 0],
    ["tab too long ago", "Tab", 101],
  ] as const)(
    "blocks a focus that did not come from tab (%s)",
    (_case, lastKey, elapsedMs) => {
      expect(
        tooltipOpenBlocked({
          enabled: true,
          cause: "focus",
          lastKey,
          elapsedMs,
        }),
      ).toBe(true);
    },
  );

  test("lets a tab focus open a turned-on tooltip", () => {
    expect(
      tooltipOpenBlocked({
        enabled: true,
        cause: "focus",
        lastKey: "Tab",
        elapsedMs: 100,
      }),
    ).toBe(false);
  });
});
