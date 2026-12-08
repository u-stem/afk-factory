import { describe, expect, test } from "bun:test";

import {
  COMMAND_LENGTH_LIMIT,
  COMMAND_PATTERN,
  hasShellSymbols,
} from "@/server/domain/command-rules";

describe("COMMAND_LENGTH_LIMIT", () => {
  test("is the length limit of a command", () => {
    expect(COMMAND_LENGTH_LIMIT).toBe(200);
  });
});

describe("COMMAND_PATTERN", () => {
  test("accepts a printable ASCII command", () => {
    expect(COMMAND_PATTERN.test("bun test --watch")).toBe(true);
  });

  test("rejects a blank command", () => {
    expect(COMMAND_PATTERN.test("   ")).toBe(false);
  });

  test("rejects a line break", () => {
    expect(COMMAND_PATTERN.test("bun test\nrm x")).toBe(false);
  });

  test("rejects a non-ASCII character", () => {
    expect(COMMAND_PATTERN.test("echo あ")).toBe(false);
  });
});

describe("hasShellSymbols", () => {
  test.each([";", "&", "|", "$", "`", "<", ">", "(", ")", "\\", "'", '"', "~"])(
    "finds a shell symbol (%s)",
    (symbol) => {
      expect(hasShellSymbols(`bun test ${symbol} x`)).toBe(true);
    },
  );

  test("accepts a plain command", () => {
    expect(hasShellSymbols("bun run lint --max-warnings=0")).toBe(false);
  });

  test("rejects a home directory path", () => {
    expect(hasShellSymbols("sh ~/bin/x")).toBe(true);
  });

  test("accepts a glob", () => {
    expect(hasShellSymbols("eslint src/**/*.ts")).toBe(false);
  });
});
