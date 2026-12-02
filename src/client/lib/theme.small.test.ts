import { describe, expect, test } from "bun:test";

import {
  getRevealRadius,
  nextTheme,
  parseThemePreference,
  resolveTheme,
} from "@/client/lib/theme";

describe("nextTheme", () => {
  test.each([
    ["light to dark", "light", "dark"],
    ["dark to light", "dark", "light"],
  ] as const)("switches to the other theme (%s)", (_case, from, to) => {
    expect(nextTheme(from)).toBe(to);
  });
});

describe("getRevealRadius", () => {
  test.each([
    ["top-left", { x: 0, y: 0, width: 300, height: 400 }, 500],
    ["bottom-right", { x: 300, y: 400, width: 300, height: 400 }, 500],
    ["off-center", { x: 60, y: 80, width: 120, height: 100 }, 100],
  ])("reaches the farthest corner (%s)", (_case, point, radius) => {
    expect(getRevealRadius(point)).toBe(radius);
  });
});

describe("parseThemePreference", () => {
  test.each(["light", "dark", "system"])(
    "accepts a known preference (%s)",
    (preference) => {
      expect(parseThemePreference(preference)).toBe(preference);
    },
  );

  test.each([
    ["unknown value", "sepia"],
    ["nothing saved", null],
  ])("falls back to system (%s)", (_case, saved) => {
    expect(parseThemePreference(saved)).toBe("system");
  });
});

describe("resolveTheme", () => {
  test.each([
    ["dark operating system", true, "dark"],
    ["light operating system", false, "light"],
  ] as const)(
    "follows the operating system (%s)",
    (_case, prefersDark, theme) => {
      expect(resolveTheme("system", prefersDark)).toBe(theme);
    },
  );

  test.each([
    ["light on a dark operating system", "light", true],
    ["dark on a light operating system", "dark", false],
  ] as const)("keeps an explicit theme (%s)", (_case, theme, prefersDark) => {
    expect(resolveTheme(theme, prefersDark)).toBe(theme);
  });
});
