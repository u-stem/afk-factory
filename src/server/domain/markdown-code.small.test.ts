import { describe, expect, test } from "bun:test";

import { codeSpan, safeSpan } from "@/server/domain/markdown-code";

describe("codeSpan", () => {
  test.each([
    ["plain text", "bun test", "`bun test`"],
    ["inner backticks", "a `b` c", "``a `b` c``"],
    ["a longer inner run", "a ``b`` c", "```a ``b`` c```"],
    ["a leading backtick", "`a", "`` `a ``"],
    ["a trailing backtick", "a`", "`` a` ``"],
    ["line breaks", "a\r\nb\n\nc", "`a b c`"],
  ])("wraps %s in one code span", (_case, text, expected) => {
    expect(codeSpan(text)).toBe(expected);
  });
});

describe("safeSpan", () => {
  test("wraps a plain text in one code span", () => {
    expect(safeSpan("src/a.ts", "hidden")).toBe("`src/a.ts`");
  });

  test.each([
    ["a closing tag", "a</details>b"],
    ["an opening tag", "a<details>b"],
    ["a less-than sign", "a<b"],
    ["a greater-than sign", "a>b"],
  ])("writes the fixed text for a text that holds %s", (_case, text) => {
    expect(safeSpan(text, "hidden")).toBe("hidden");
  });

  test("cuts a text that is longer than the limit", () => {
    expect(safeSpan("abcdef", "hidden", 3)).toBe("`abc…`");
  });

  test("does not cut a text inside a surrogate pair", () => {
    expect(safeSpan("a😀b", "hidden", 2)).toBe("`a😀…`");
  });

  test("keeps a text that is as long as the limit", () => {
    expect(safeSpan("abc", "hidden", 3)).toBe("`abc`");
  });

  test("does not cut a text when there is no limit", () => {
    expect(safeSpan("a".repeat(500), "hidden")).toBe(`\`${"a".repeat(500)}\``);
  });
});
