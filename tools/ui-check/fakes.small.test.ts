import { describe, expect, test } from "bun:test";

import { shellQuote } from "./fakes";

describe("shellQuote", () => {
  test.each([
    ["plain path", "/tmp/a", "'/tmp/a'"],
    ["space", "/tmp/a b", "'/tmp/a b'"],
    ["single quote", "/tmp/it's", "'/tmp/it'\\''s'"],
    ["dollar sign", "/tmp/$HOME", "'/tmp/$HOME'"],
  ])("makes one literal shell word (%s)", (_case, text, quoted) => {
    expect(shellQuote(text)).toBe(quoted);
  });
});
