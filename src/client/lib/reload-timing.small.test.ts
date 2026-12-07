import { describe, expect, test } from "bun:test";

import {
  shouldReloadOnTick,
  shouldReloadOnVisibilityChange,
} from "@/client/lib/reload-timing";

describe("shouldReloadOnTick", () => {
  test.each([
    ["visible tab", false, false, true],
    ["visible tab that also reloads while hidden", false, true, true],
    ["hidden tab", true, false, false],
    ["hidden tab that reloads while hidden", true, true, true],
  ])("decides for a %s", (_case, hidden, whileHidden, expected) => {
    expect(shouldReloadOnTick(hidden, whileHidden)).toBe(expected);
  });
});

describe("shouldReloadOnVisibilityChange", () => {
  test.each([
    ["becoming visible while polling", false, true, false, true],
    ["becoming visible while not polling", false, false, false, true],
    [
      "becoming hidden while polling without reload while hidden",
      true,
      true,
      false,
      false,
    ],
    [
      "becoming hidden while polling with reload while hidden",
      true,
      true,
      true,
      true,
    ],
    ["becoming hidden while not polling", true, false, true, false],
  ])("decides for %s", (_case, hidden, polling, whileHidden, expected) => {
    expect(shouldReloadOnVisibilityChange(hidden, polling, whileHidden)).toBe(
      expected,
    );
  });
});
