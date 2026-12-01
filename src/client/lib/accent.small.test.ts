import { describe, expect, test } from "bun:test";
import { DEFAULT_ACCENT, parseAccent } from "@/client/lib/accent";

describe("parseAccent", () => {
  test("accepts a known accent", () => {
    expect(parseAccent("purple")).toBe("purple");
  });

  test("falls back to the default for an unknown value", () => {
    expect(parseAccent("indigo")).toBe(DEFAULT_ACCENT);
  });

  test("falls back to the default when nothing is saved", () => {
    expect(parseAccent(null)).toBe(DEFAULT_ACCENT);
  });
});
