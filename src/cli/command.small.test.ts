import { describe, expect, test } from "bun:test";

import {
  closest,
  type CommandSpec,
  flagOption,
  parseCommandArgs,
  stringOption,
  takeOne,
  takeOptional,
  takePositionals,
} from "@/cli/command";
import { CliError } from "@/cli/errors";

const SPEC: CommandSpec = {
  name: "demo",
  group: "見る",
  summary: "demo",
  positionals: [{ name: "タスク" }, { name: "タイトル", joined: true }],
  options: {
    kind: { type: "string", short: "k", value: "種別", description: "kind" },
    done: { type: "boolean", description: "done" },
    edit: { type: "boolean", short: "e", description: "edit" },
  },
  examples: [],
  run: async () => {},
};

const ONE: CommandSpec = { ...SPEC, positionals: [{ name: "タスク" }] };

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
      positionals: ["16", "a b"],
      help: false,
    });
  });

  test.each([
    ["--help", ["--help"]],
    ["-h", ["-h"]],
  ])("reads %s as a request for the help", (_case, argv) => {
    expect(parseCommandArgs(SPEC, argv).help).toBe(true);
  });

  test.each([
    ["a short name with a space", ["16", "t", "-k", "bug"]],
    ["a short name joined to its value", ["16", "t", "-kbug"]],
    ["a short name joined with =", ["16", "t", "-k=bug"]],
  ])("reads a value given by %s", (_case, argv) => {
    expect(parseCommandArgs(SPEC, argv).values).toEqual({ kind: "bug" });
  });

  test("reads a short flag", () => {
    expect(parseCommandArgs(SPEC, ["16", "t", "-e"]).values).toEqual({
      edit: true,
    });
  });

  test("leaves a title that looks like a short name with = after --", () => {
    expect(parseCommandArgs(SPEC, ["16", "--", "-k=bug"]).positionals).toEqual([
      "16",
      "-k=bug",
    ]);
  });

  test("keeps a value of a short name that is joined with = and starts with a dash", () => {
    expect(parseCommandArgs(SPEC, ["16", "t", "-k=-x"]).values).toEqual({
      kind: "-x",
    });
  });

  test("keeps a title that starts with a dash after --", () => {
    expect(parseCommandArgs(SPEC, ["16", "--", "-x"]).positionals).toEqual([
      "16",
      "-x",
    ]);
  });

  test("keeps an option value that starts with a dash when joined with =", () => {
    expect(parseCommandArgs(SPEC, ["16", "t", "--kind=-x"]).values).toEqual({
      kind: "-x",
    });
  });

  test("does not count the positionals when the help is asked for", () => {
    expect(parseCommandArgs(SPEC, ["--help"]).positionals).toEqual([]);
  });

  test("rejects an extra positional of a command that takes none", () => {
    const NONE: CommandSpec = { ...SPEC, positionals: [] };

    expect(() => parseCommandArgs(NONE, ["foo"])).toThrow(
      "余分な引数があります: foo",
    );
  });

  test("asks for a missing positional", () => {
    expect(() => parseCommandArgs(SPEC, ["--done"])).toThrow(
      "<タスク> を指定してください。",
    );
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

describe("takePositionals for a value that takes one or more", () => {
  const MANY: CommandSpec = {
    ...SPEC,
    positionals: [{ name: "タスク", many: true }],
  };

  test("keeps each value apart", () => {
    expect(takePositionals(MANY, ["16", "17", "18"])).toEqual([
      "16",
      "17",
      "18",
    ]);
  });

  test("asks for at least one", () => {
    expect(() => takePositionals(MANY, [])).toThrow(
      "<タスク> を指定してください。",
    );
  });
});

describe("takeOptional", () => {
  const OPTIONAL: CommandSpec = {
    ...SPEC,
    positionals: [{ name: "タスク", optional: true }],
  };

  test("returns the value that is given", () => {
    expect(takeOptional(OPTIONAL, ["16"])).toBe("16");
  });

  test("returns nothing when the value is left out", () => {
    expect(takeOptional(OPTIONAL, [])).toBeUndefined();
  });

  test("rejects an extra value", () => {
    expect(() => takeOptional(OPTIONAL, ["16", "17"])).toThrow(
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

const SPEC_WITHOUT_TITLE: CommandSpec = {
  ...SPEC,
  positionals: [{ name: "タスク" }],
};
const SPEC_WITHOUT_VALUE: CommandSpec = {
  ...SPEC,
  options: { done: { type: "boolean", description: "done" } },
};

// 使えないオプションを渡して、誤りの次の手を読む。
function hintOf(
  spec: CommandSpec,
  argv: readonly string[],
): string | undefined {
  try {
    parseCommandArgs(spec, argv);
  } catch (error) {
    if (error instanceof CliError) return error.hint;
  }
  throw new Error("expected a CliError");
}

describe("an option whose value is a number", () => {
  const COUNTED: CommandSpec = {
    ...SPEC,
    positionals: [],
    options: {
      limit: {
        type: "string",
        short: "L",
        value: "件数",
        numeric: true,
        description: "limit",
      },
      kind: { type: "string", short: "k", value: "種別", description: "kind" },
    },
  };

  test.each([
    ["the short name", ["-L", "-5"]],
    ["the long name", ["--limit", "-5"]],
  ])("takes a negative number after %s as its value", (_case, argv) => {
    expect(stringOption(parseCommandArgs(COUNTED, argv), "limit")).toBe("-5");
  });

  test("does not take a negative number for an option that is not a number", () => {
    expect(() => parseCommandArgs(COUNTED, ["-k", "-5"])).toThrow(
      "--kind の値が - で始まっているので、オプションと見分けられません。",
    );
  });

  test("does not take something else that starts with a dash", () => {
    expect(() => parseCommandArgs(COUNTED, ["-L", "-x"])).toThrow(
      "--limit の値が - で始まっているので、オプションと見分けられません。",
    );
  });

  test("leaves what follows a double dash alone", () => {
    const spec: CommandSpec = {
      ...COUNTED,
      positionals: [{ name: "語", many: true }],
    };

    expect(parseCommandArgs(spec, ["--", "-L", "-5"]).positionals).toEqual([
      "-L",
      "-5",
    ]);
  });
});

describe("the usage errors of the options", () => {
  function usageOf(argv: readonly string[]): CliError {
    try {
      parseCommandArgs(SPEC, argv);
    } catch (error) {
      if (error instanceof CliError) return error;
    }
    throw new Error("expected a CliError");
  }

  test("names a short option as it was typed", () => {
    expect(usageOf(["16", "t", "-fix"]).message).toBe(
      "不明なオプションです: -fix",
    );
  });

  test("tells how to write a title that starts with a dash", () => {
    expect(usageOf(["16", "t", "-fix"]).hint).toContain(
      "- で始まるタイトルは -- の後ろに書きます（afktory demo -- -fix を直す）。",
    );
  });

  test("tells how to write an option value that starts with a dash", () => {
    expect(usageOf(["16", "t", "-fix"]).hint).toContain(
      "- で始まるオプションの値は = で指定します（--kind=-x）。",
    );
  });

  test("gives the dash hint of the description when the command has one", () => {
    const spec: CommandSpec = {
      ...SPEC,
      positionals: [],
      options: {
        kind: { type: "string", value: "種別", description: "kind" },
        description: { type: "string", value: "文", description: "d" },
      },
    };

    expect(hintOf(spec, ["-fix"])).toBe(
      "- で始まるオプションの値は = で指定します（--description=-x）。",
    );
  });

  test("leaves the title out of the dash hint for a command that takes no title", () => {
    expect(hintOf(SPEC_WITHOUT_TITLE, ["-fix"])).not.toContain("タイトル");
  });

  test("leaves the value out of the dash hint for a command that takes no option value", () => {
    expect(hintOf(SPEC_WITHOUT_VALUE, ["-fix"])).not.toContain(
      "オプションの値",
    );
  });

  test("gives no dash hint to a command that takes neither", () => {
    expect(
      hintOf({ ...SPEC, positionals: [], options: {} }, ["-5"]),
    ).toBeUndefined();
  });

  test("tells how to write the dash for a long option that is not close to any", () => {
    expect(usageOf(["16", "t", "--zzzzzzzzzz"]).hint).toContain("-- の後ろ");
  });

  test("suggests the closest option instead of the dash hint for a long option", () => {
    expect(usageOf(["16", "t", "--dnoe"]).hint).toBe("もしかして: --done");
  });

  test("names a short option that is joined to a value", () => {
    expect(usageOf(["16", "t", "-x=1"]).message).toBe(
      "不明なオプションです: -x=1",
    );
  });

  test("tells that an option value starting with a dash needs an equals sign", () => {
    const error = usageOf(["16", "t", "--kind", "-x"]);

    expect([error.message, error.hint]).toEqual([
      "--kind の値が - で始まっているので、オプションと見分けられません。",
      "--kind=<値> のように、= でつないでください（例: --description=-x）。",
    ]);
  });

  test("names the long option when a short option lacks its value", () => {
    expect(usageOf(["16", "t", "-k"]).message).toBe(
      "--kind には値が必要です。",
    );
  });

  test("names the long option when the value of a short option looks like an option", () => {
    expect(usageOf(["16", "t", "-k", "-x"]).hint).toBe(
      "--kind=<値> のように、= でつないでください（例: --description=-x）。",
    );
  });

  test("names the long option when a short flag is given a value", () => {
    expect(usageOf(["16", "t", "-e=1"]).message).toBe(
      "--edit には値を付けません。",
    );
  });

  test("tells an option that lacks its value", () => {
    expect(usageOf(["16", "t", "--kind"]).message).toBe(
      "--kind には値が必要です。",
    );
  });

  test("tells a flag that is given a value", () => {
    expect(usageOf(["16", "t", "--done=1"]).message).toBe(
      "--done には値を付けません。",
    );
  });

  test("removes control characters from the option it names", () => {
    expect(usageOf(["16", "t", "--a\u001b[2Jb"]).message).toBe(
      "不明なオプションです: --a[2Jb",
    );
  });
});
