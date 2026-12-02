import { describe, expect, test } from "bun:test";

import { DEFAULT_ACCENT, parseAccent } from "@/client/lib/accent";

describe("parseAccent", () => {
  test("accepts a known accent", () => {
    expect(parseAccent("purple")).toBe("purple");
  });

  test.each([
    ["unknown value", "indigo"],
    ["nothing saved", null],
  ])("falls back to the default (%s)", (_case, saved) => {
    expect(parseAccent(saved)).toBe(DEFAULT_ACCENT);
  });
});
