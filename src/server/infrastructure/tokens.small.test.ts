import { describe, expect, test } from "bun:test";

import { randomToken, sameToken } from "@/server/infrastructure/tokens";

describe("randomToken", () => {
  test("is 32 bytes in base64url", () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test("differs every time", () => {
    expect(randomToken()).not.toBe(randomToken());
  });
});

describe("sameToken", () => {
  test("accepts the same value", () => {
    expect(sameToken("abc", "abc")).toBe(true);
  });

  test.each([
    ["another value of the same length", "abd"],
    ["a shorter value", "ab"],
    ["a longer value", "abcd"],
    ["nothing", ""],
  ])("refuses %s", (_case, given) => {
    expect(sameToken(given, "abc")).toBe(false);
  });
});
