import { describe, expect, test } from "bun:test";

import {
  hashToken,
  randomDigits,
  randomToken,
  sameToken,
} from "@/server/infrastructure/tokens";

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

describe("hashToken", () => {
  test("is the SHA-256 of the value in base64url", () => {
    expect(hashToken("abc")).toBe(
      "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0",
    );
  });
});

describe("randomDigits", () => {
  test("has the wanted number of digits, with the leading zeros", () => {
    const drawn = Array.from({ length: 200 }, () => randomDigits(4));

    expect(drawn.filter((digits) => !/^\d{4}$/.test(digits))).toEqual([]);
  });
});
