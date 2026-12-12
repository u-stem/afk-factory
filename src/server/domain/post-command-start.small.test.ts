import { describe, expect, test } from "bun:test";

import { commandStartEdits } from "@/server/domain/post-command-start";
import { applyEdits } from "@/server/domain/post-markdown-scan";
import type { Span } from "@/server/domain/text-span";

function neutralise(text: string, code: readonly Span[] = []): string {
  return applyEdits(text, commandStartEdits(text, code));
}

describe("commandStartEdits", () => {
  test.each([
    ["a slash command", "/approve", "\\/approve"],
    ["a command with an underscore and a digit", "/run_2 now", "\\/run_2 now"],
    ["a command that ends the line", "x\n/lgtm", "x\n\\/lgtm"],
    ["a merge bot", "bors r+", "&#98;ors r+"],
    ["a test request", "Ok To Test", "&#79;k To Test"],
    ["a command after a quote and a list", "> - /approve", "> - \\/approve"],
    ["a command after a number", "12. /approve", "12. \\/approve"],
    ["a command after a task mark", "- [x] /approve", "- [x] \\/approve"],
    ["a command after a tab", "\t/approve", "\t\\/approve"],
    ["two commands", "/a\n/b", "\\/a\n\\/b"],
  ])("neutralises %s", (_name, input, expected) => {
    expect(neutralise(input)).toBe(expected);
  });

  test.each([
    ["a path", "/api/x"],
    ["a command in the middle", "do /approve"],
    ["a command with a trailing symbol", "/approve!"],
    ["a word that continues", "borsx"],
    ["a text without a command", "hello"],
    ["an empty text", ""],
    ["a slash alone", "/"],
  ])("leaves %s", (_name, input) => {
    expect(neutralise(input)).toBe(input);
  });

  test("leaves a command inside code", () => {
    expect(neutralise("/approve", [{ start: 0, end: 8 }])).toBe("/approve");
  });

  test("finds the range that holds the line among many", () => {
    const text = "/a\n/b\n/c";
    expect(
      neutralise(text, [
        { start: 0, end: 2 },
        { start: 6, end: 8 },
      ]),
    ).toBe("/a\n\\/b\n/c");
  });

  test("works in a short time for many lines", () => {
    const text = "/approve\n".repeat(20_000);
    expect(commandStartEdits(text, []).length).toBe(20_000);
  });
});
