import { describe, expect, test } from "bun:test";

import { codeSpan } from "@/server/domain/markdown-code";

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
