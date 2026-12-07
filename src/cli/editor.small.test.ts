import { describe, expect, test } from "bun:test";

import { chooseEditor, splitCommand } from "@/cli/editor";

describe("splitCommand", () => {
  test.each([
    ["one word", "vi", ["vi"]],
    ["a command with an option", "code --wait", ["code", "--wait"]],
    ["runs of spaces and tabs", "  code \t --wait  ", ["code", "--wait"]],
    [
      "a path with spaces in single quotes",
      "'/Applications/Sublime Text/subl' -w",
      ["/Applications/Sublime Text/subl", "-w"],
    ],
    [
      "a path with spaces in double quotes",
      '"/Applications/Sublime Text/subl" -w',
      ["/Applications/Sublime Text/subl", "-w"],
    ],
    ["an escaped quote in double quotes", '"a\\"b"', ['a"b']],
    ["an escaped backslash in double quotes", '"a\\\\b"', ["a\\b"]],
    ["a backslash that escapes nothing in double quotes", '"a\\nb"', ["a\\nb"]],
    ["a backslash in single quotes", "'a\\b'", ["a\\b"]],
    ["an escaped space", "my\\ editor -w", ["my editor", "-w"]],
    ["a trailing backslash", "vi\\", ["vi\\"]],
    ["an empty quoted word", 'vi ""', ["vi", ""]],
    ["quotes in the middle of a word", "a'b c'd", ["ab cd"]],
    ["nothing", "   ", []],
  ])("splits %s", (_case, text, expected) => {
    expect(splitCommand(text)).toEqual(expected);
  });

  test.each([
    ["a shell variable", "ed $HOME", ["ed", "$HOME"]],
    ["a command substitution", "ed $(touch x)", ["ed", "$(touch", "x)"]],
    ["a semicolon and a pipe", "ed ; rm | cat", ["ed", ";", "rm", "|", "cat"]],
    ["a glob", "ed *", ["ed", "*"]],
  ])("leaves %s as plain characters", (_case, text, expected) => {
    expect(splitCommand(text)).toEqual(expected);
  });

  test.each([
    ["a single quote", "vi 'abc"],
    ["a double quote", 'vi "abc'],
  ])("refuses a command with an unclosed %s", (_case, text) => {
    expect(splitCommand(text)).toBeUndefined();
  });
});

describe("chooseEditor", () => {
  test("prefers VISUAL over EDITOR", () => {
    expect(chooseEditor({ VISUAL: "code --wait", EDITOR: "nano" })).toEqual({
      kind: "ok",
      command: "code",
      args: ["--wait"],
    });
  });

  test("uses EDITOR when VISUAL is not set", () => {
    expect(chooseEditor({ EDITOR: "nano" })).toEqual({
      kind: "ok",
      command: "nano",
      args: [],
    });
  });

  test("skips a variable that is empty or only spaces", () => {
    expect(chooseEditor({ VISUAL: "", EDITOR: " " })).toEqual({
      kind: "ok",
      command: "vi",
      args: [],
    });
  });

  test("falls back to vi", () => {
    expect(chooseEditor({})).toEqual({ kind: "ok", command: "vi", args: [] });
  });

  test("names the variable that cannot be read", () => {
    expect(chooseEditor({ VISUAL: "vi 'x", EDITOR: "nano" })).toEqual({
      kind: "invalid_command",
      variable: "VISUAL",
    });
  });
});
