import { describe, expect, test } from "bun:test";

import {
  colorEnabled,
  createStyle,
  MARK_KINDS,
  withMark,
} from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";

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

  test.each(["bold", "dim", "red", "green", "yellow", "cyan"] as const)(
    "returns the text as it is when disabled (%s)",
    (name) => {
      expect(createStyle(false)[name]("x")).toBe("x");
    },
  );

  test.each(["bold", "dim", "green", "yellow", "cyan"] as const)(
    "wraps the text when enabled (%s)",
    (name) => {
      expect(createStyle(true)[name]("x")).toContain("x\u001b[");
    },
  );
});

describe("marks", () => {
  test.each([
    ["done", "\u001b[32m✓\u001b[39m"],
    ["attention", "\u001b[33m!\u001b[39m"],
    ["failed", "\u001b[31m✗\u001b[39m"],
    ["running", "\u001b[36m›\u001b[39m"],
    ["idle", "\u001b[2m-\u001b[22m"],
  ] as const)("paints the mark with its color (%s)", (kind, expected) => {
    expect(createStyle(true).mark(kind)).toBe(expected);
  });

  test.each(MARK_KINDS)(
    "takes one column on a terminal that shows Japanese (%s)",
    (kind) => {
      expect(
        displayWidth(createStyle(false, true).mark(kind), {
          ambiguousWide: true,
        }),
      ).toBe(1);
    },
  );

  test("keeps the marks on a terminal that has no color", () => {
    expect(createStyle(false, true).mark("done")).toBe("✓");
  });

  test("leaves the marks out when the output is not a terminal", () => {
    expect(createStyle(false).mark("done")).toBe("");
  });

  test("tells whether the marks are on", () => {
    expect([
      createStyle(false).marked,
      createStyle(false, true).marked,
      createStyle(true).marked,
    ]).toEqual([false, true, true]);
  });

  test("tells whether the colors are on", () => {
    expect([
      createStyle(false).colored,
      createStyle(false, true).colored,
      createStyle(true).colored,
    ]).toEqual([false, false, true]);
  });
});

describe("withMark", () => {
  test("puts the mark before the text on a terminal", () => {
    expect(withMark(createStyle(false, true), "done", "できました。")).toBe(
      "✓ できました。",
    );
  });

  test("returns the text as it is when the output is not a terminal", () => {
    expect(withMark(createStyle(false), "done", "できました。")).toBe(
      "できました。",
    );
  });
});
