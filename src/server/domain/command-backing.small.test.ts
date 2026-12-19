import { describe, expect, test } from "bun:test";

import { backedByRecord } from "@/server/domain/command-backing";

describe("backedByRecord", () => {
  test("backs a command that the record holds as it is", () => {
    expect(
      backedByRecord(["bun test src/a.test.ts"])("bun test src/a.test.ts"),
    ).toBe(true);
  });

  test("does not back a command that the record does not hold", () => {
    expect(backedByRecord(["bun test"])("bun run e2e")).toBe(false);
  });

  test("does not back a command when the record is empty", () => {
    expect(backedByRecord([])("bun run e2e")).toBe(false);
  });

  test.each([
    ["different spaces", "bun   test\tsrc/a.test.ts", "bun test src/a.test.ts"],
    ["quotes", 'bun test "src/a.test.ts"', "bun test src/a.test.ts"],
    ["a different case", "Bun Test", "bun test"],
    [
      "a flag the record lacks",
      "bun test --coverage src/a.test.ts",
      "bun test src/a.test.ts",
    ],
    [
      "a flag only the record has",
      "bun test src/a.test.ts",
      "bun test --bail src/a.test.ts",
    ],
    [
      "a prompt-free run of a script",
      "bun run test:parallel",
      "bun test:parallel",
    ],
    ["bun run and bunx", "bunx tsc --noEmit", "bun run tsc"],
    [
      "bunx and a binary path",
      "bunx tsc --noEmit",
      "./node_modules/.bin/tsc -p tsconfig.json",
    ],
    [
      "a working directory flag",
      "bun run test:parallel",
      "bun run --cwd /work/tree test:parallel",
    ],
    [
      "a working directory flag with an equal sign",
      "bun run test",
      "bun --cwd=/work/tree run test",
    ],
    [
      "an environment variable",
      "bun test a.test.ts",
      "COVERAGE=off bun test a.test.ts",
    ],
    [
      "a cd before",
      "bun test a.test.ts",
      "cd /work/tree && bun test a.test.ts",
    ],
    [
      "a cd in the written command",
      "cd /work/tree && bun test a.test.ts",
      "bun test a.test.ts",
    ],
    ["a pipe after", "bun test", "bun test 2>&1 | tail -20"],
    ["a redirect after", "bun test", "bun test > /tmp/out.txt"],
    [
      "a path in front of an argument",
      "bun test src/a.test.ts",
      "bun test /work/tree/src/a.test.ts",
    ],
    [
      "a dot slash in front of an argument",
      "bun test ./src/a.test.ts",
      "bun test src/a.test.ts",
    ],
    [
      "a command on a later line",
      "git diff --stat",
      "git status\ngit diff --stat",
    ],
    [
      "a written command that adds an argument",
      "bun test src/a.test.ts",
      "bun test",
    ],
    ["a sudo before", "git status", "sudo git status"],
  ])("backs a command across %s", (_case, written, recorded) => {
    expect(backedByRecord([recorded])(written)).toBe(true);
  });

  test("backs a command by the name of a check", () => {
    expect(backedByRecord(["lint"])("bun run lint")).toBe(true);
  });

  test("backs a command by the command of a check", () => {
    expect(backedByRecord(["bunx oxlint --deny-warnings"])("bunx oxlint")).toBe(
      true,
    );
  });

  test("backs a command when one segment of it is backed", () => {
    expect(backedByRecord(["bun test"])("cd web && bun test | tail")).toBe(
      true,
    );
  });

  test("does not back a command whose every segment is unknown", () => {
    expect(backedByRecord(["bun test"])("bun run e2e | tail")).toBe(false);
  });

  test.each([
    ["only an environment variable", "FOO=bar"],
    ["only variables", "FOO=bar && BAZ=1"],
    ["only a launcher", "bun --version"],
  ])(
    "backs a command that is %s, because it holds no word to compare",
    (_case, written) => {
      expect(backedByRecord(["git status"])(written)).toBe(true);
    },
  );

  test("ignores the empty part after a separator", () => {
    expect(backedByRecord(["bun test"])("bun test &&")).toBe(true);
  });

  test("backs a command that holds no word to compare", () => {
    expect(backedByRecord(["bun test"])("cd /work/tree")).toBe(true);
  });

  test("does not back a command by a single word of a longer one", () => {
    expect(backedByRecord(["bun test"])("git test")).toBe(false);
  });

  test("does not back a command that differs in the first word", () => {
    expect(backedByRecord(["git diff --stat"])("svn diff --stat")).toBe(false);
  });

  test("does not back a command whose argument differs", () => {
    expect(
      backedByRecord(["bun test src/a.test.ts"])("bun test src/b.test.ts"),
    ).toBe(false);
  });

  test("does not back a command by a longer path that only ends the same", () => {
    expect(
      backedByRecord(["bun test src/xa.test.ts"])("bun test a.test.ts"),
    ).toBe(false);
  });
});
