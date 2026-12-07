import { describe, expect, test } from "bun:test";

import { colorEnabled, createStyle } from "@/cli/lib/style";

describe("colorEnabled", () => {
  test.each([
    ["a terminal", true, {}, true],
    ["a pipe", false, {}, false],
    ["NO_COLOR set", true, { NO_COLOR: "1" }, false],
    ["NO_COLOR empty", true, { NO_COLOR: "" }, true],
    ["a dumb terminal", true, { TERM: "dumb" }, false],
    ["a color terminal", true, { TERM: "xterm-256color" }, true],
  ])(
    "decides from the output and the environment (%s)",
    (_case, isTty, env, expected) => {
      expect(colorEnabled(isTty, env)).toBe(expected);
    },
  );

  test("does not paint when --no-color is given", () => {
    expect(colorEnabled(true, {}, true)).toBe(false);
  });
});

describe("createStyle", () => {
  test("wraps the text in escape codes when enabled", () => {
    expect(createStyle(true).red("x")).toBe("\u001b[31mx\u001b[39m");
  });

  test.each(["bold", "dim", "red", "green", "yellow"] as const)(
    "returns the text as it is when disabled (%s)",
    (name) => {
      expect(createStyle(false)[name]("x")).toBe("x");
    },
  );

  test.each(["bold", "dim", "green", "yellow"] as const)(
    "wraps the text when enabled (%s)",
    (name) => {
      expect(createStyle(true)[name]("x")).toContain("x\u001b[");
    },
  );
});
