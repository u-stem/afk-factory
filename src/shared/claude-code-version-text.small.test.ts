import { describe, expect, test } from "bun:test";

import {
  CLAUDE_CODE_NAME,
  claudeCodeVersionsText,
} from "@/shared/claude-code-version-text";

describe("claudeCodeVersionsText", () => {
  test("writes the product name the screens use alone", () => {
    expect(CLAUDE_CODE_NAME).toBe("Claude Code");
  });

  test("writes one version after the product name", () => {
    expect(claudeCodeVersionsText(["2.1.348"])).toBe("Claude Code 2.1.348");
  });

  test("joins several versions with 、 in the order given", () => {
    expect(claudeCodeVersionsText(["2.1.348", "2.1.349"])).toBe(
      "Claude Code 2.1.348、2.1.349",
    );
  });
});
