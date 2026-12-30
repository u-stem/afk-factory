import { describe, expect, test } from "bun:test";

import { shellWord } from "@/cli/lib/shell";

describe("shellWord", () => {
  test("leaves a word of safe characters as it is", () => {
    expect(shellWord("/Users/example/.local/bin/afktory")).toBe(
      "/Users/example/.local/bin/afktory",
    );
  });

  test("quotes a word with a space", () => {
    expect(shellWord("/Users/my name/bin")).toBe("'/Users/my name/bin'");
  });

  test("escapes a single quote", () => {
    expect(shellWord("it's")).toBe("'it'\\''s'");
  });

  test("quotes an empty word", () => {
    expect(shellWord("")).toBe("''");
  });

  test("quotes a word that the shell would expand", () => {
    expect(shellWord("$HOME/a")).toBe("'$HOME/a'");
  });
});
