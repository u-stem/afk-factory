import { describe, expect, test } from "bun:test";

import { countGraphemes } from "@/server/domain/validation";

describe("countGraphemes", () => {
  test("counts each ASCII character", () => {
    expect(countGraphemes("abc")).toBe(3);
  });

  test.each([
    ["family emoji joined by ZWJ", "👨‍👩‍👧‍👦"],
    ["flag made of two regional indicators", "🇯🇵"],
    ["letter with a combining accent", "é"],
    ["kana with a combining voiced mark", "が"],
  ])("counts a combined character as one (%s)", (_case, text) => {
    expect(countGraphemes(text)).toBe(1);
  });

  test("counts an empty string as zero", () => {
    expect(countGraphemes("")).toBe(0);
  });
});
