import { describe, expect, test } from "bun:test";

import {
  closest,
  type CommandSpec,
  flagOption,
  parseCommandArgs,
  stringOption,
  takeOne,
  takePositionals,
} from "@/cli/command";
import { CliError } from "@/cli/errors";

const SPEC: CommandSpec = {
  name: "demo",
  group: "見る",
  summary: "demo",
  positionals: [{ name: "項目" }, { name: "タイトル", joined: true }],
  options: {
    kind: { type: "string", value: "種別", description: "kind" },
    done: { type: "boolean", description: "done" },
  },
  examples: [],
  run: async () => {},
};

const ONE: CommandSpec = { ...SPEC, positionals: [{ name: "項目" }] };

describe("closest", () => {
  test.each([
    ["a missing letter", "lst", "list"],
    ["a swapped pair", "dnoe", "done"],
    ["a wrong letter", "shaw", "show"],
    ["the start of a name", "uncan", "uncancel"],
  ])("finds the name for %s", (_case, input, expected) => {
    expect(closest(input, ["list", "show", "done", "uncancel"])).toBe(expected);
  });

  test("finds nothing for a word that is far from every name", () => {
    expect(closest("zzzzzz", ["list", "show"])).toBeUndefined();
  });

  test("does not take a one-letter start for a match", () => {
    expect(closest("l", ["lsx-zzzz"])).toBeUndefined();
  });
});

describe("parseCommandArgs", () => {
  test("separates the values and the positionals", () => {
    const args = parseCommandArgs(SPEC, [
      "16",
      "--kind",
      "bug",
      "--done",
      "a",
      "b",
    ]);

    expect(args).toEqual({
      values: { kind: "bug", done: true },
      positionals: ["16", "a", "b"],
      help: false,
    });
  });

  test.each([
    ["--help", ["--help"]],
    ["-h", ["-h"]],
  ])("reads %s as a request for the help", (_case, argv) => {
    expect(parseCommandArgs(SPEC, argv).help).toBe(true);
  });

  test("keeps a title that starts with a dash after --", () => {
    expect(parseCommandArgs(SPEC, ["16", "--", "-x"]).positionals).toEqual([
      "16",
      "-x",
    ]);
  });

  test.each([
    ["an unknown option", ["--bogus"]],
    ["an option without its value", ["--kind"]],
    ["a flag with a value", ["--done=1"]],
    ["an option whose value looks like an option", ["--kind", "--done"]],
  ])("rejects %s as a usage error", (_case, argv) => {
    expect(() => parseCommandArgs(SPEC, argv)).toThrow(CliError);
  });
});

describe("takePositionals", () => {
  test("joins the rest into the last value that is joined", () => {
    expect(takePositionals(SPEC, ["16", "a", "b", "c"])).toEqual([
      "16",
      "a b c",
    ]);
  });

  test.each([
    ["nothing", []],
    ["only the first value", ["16"]],
  ])("asks for the missing value (%s)", (_case, positionals) => {
    expect(() => takePositionals(SPEC, positionals)).toThrow(CliError);
  });

  test("rejects an extra value", () => {
    expect(() => takePositionals(ONE, ["16", "17"])).toThrow(
      "余分な引数があります: 17",
    );
  });
});

describe("takeOne", () => {
  test("returns the only value", () => {
    expect(takeOne(ONE, ["16"])).toBe("16");
  });
});

describe("stringOption and flagOption", () => {
  const args = { values: { kind: "bug", done: true }, positionals: [] };

  test.each([
    ["a value that is given", "kind", "bug"],
    ["an option that is not given", "other", undefined],
    ["a flag, which has no string", "done", undefined],
  ])("reads %s as a string", (_case, name, expected) => {
    expect(stringOption(args, name)).toBe(expected);
  });

  test.each([
    ["a flag that is given", "done", true],
    ["a flag that is not given", "other", false],
    ["a string, which is not a flag", "kind", false],
  ])("reads %s as a flag", (_case, name, expected) => {
    expect(flagOption(args, name)).toBe(expected);
  });
});
