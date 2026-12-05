import { describe, expect, test } from "bun:test";

import { tooltipGate, tooltipOpenBlocked } from "@/client/lib/tooltip-open";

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

describe("tooltipGate", () => {
  test.each([
    ["just turned on", true, false],
    ["just turned off", false, true],
  ])(
    "waits for a new trigger event after a toggle (%s)",
    (_case, enabled, wasEnabled) => {
      expect(
        tooltipGate({ enabled, wasEnabled, armed: true, open: true }).armed,
      ).toBe(false);
    },
  );

  test.each([
    ["armed", true],
    ["not armed yet", false],
  ])("keeps the trigger state while nothing toggles (%s)", (_case, armed) => {
    expect(
      tooltipGate({ enabled: true, wasEnabled: true, armed, open: false })
        .armed,
    ).toBe(armed);
  });

  test.each([
    ["turned on and armed", true, true, true],
    ["turned on, not armed", true, false, false],
    ["turned off", false, true, false],
  ])(
    "renders the content only when turned on and armed (%s)",
    (_case, enabled, armed, expected) => {
      expect(
        tooltipGate({ enabled, wasEnabled: enabled, armed, open: true })
          .rendersContent,
      ).toBe(expected);
    },
  );

  test.each([
    ["rendered and open", true, true, true],
    ["rendered, closed", true, false, false],
    ["open, not armed", false, true, false],
  ])(
    "counts the tooltip as shown only when rendered and open (%s)",
    (_case, armed, open, expected) => {
      expect(
        tooltipGate({ enabled: true, wasEnabled: true, armed, open }).shown,
      ).toBe(expected);
    },
  );
});
