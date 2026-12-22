import { describe, expect, test } from "bun:test";

import { shellWord } from "@/server/infrastructure/process/shell-word";

describe("shellWord", () => {
  test.each([
    ["/opt/bun/bin/bun", "/opt/bun/bin/bun"],
    ["/Users/me/My Data", "'/Users/me/My Data'"],
    ["it's", "'it'\\''s'"],
    ["$(id)", "'$(id)'"],
    ["", "''"],
  ])("writes %p as %p", (text, word) => {
    expect(shellWord(text)).toBe(word);
  });
});
