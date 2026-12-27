import { describe, expect, test } from "bun:test";

import {
  PHONE_NAME_FALLBACK,
  PHONE_NAME_LIMIT,
  phoneNameOf,
} from "@/server/domain/phone";

describe("phoneNameOf", () => {
  test("keeps an ordinary name", () => {
    expect(phoneNameOf("仕事用の iPhone")).toBe("仕事用の iPhone");
  });

  test("drops line breaks, control characters and direction marks", () => {
    expect(phoneNameOf("iPh\u0000one\u202e\n")).toBe("iPhone");
  });

  test("cuts a long name", () => {
    expect(phoneNameOf("x".repeat(100))).toBe("x".repeat(PHONE_NAME_LIMIT));
  });

  test("does not cut a character in half", () => {
    const name = `${"x".repeat(PHONE_NAME_LIMIT - 1)}📱📱`;

    expect(phoneNameOf(name)).toBe(`${"x".repeat(PHONE_NAME_LIMIT - 1)}📱`);
  });

  test.each(["", "   ", "\u200b"])("names a phone without a name", (raw) => {
    expect(phoneNameOf(raw)).toBe(PHONE_NAME_FALLBACK);
  });
});
