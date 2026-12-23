import { describe, expect, test } from "bun:test";

import { parseBenchArgs } from "./args";

describe("parseBenchArgs", () => {
  test("runs the everyday problems twice up to 60 dollars by default", () => {
    expect(parseBenchArgs([])).toEqual({
      kind: "compare",
      base: undefined,
      models: [null, null],
      problems: "everyday",
      rounds: 2,
      limitUsd: 60,
      judgeModel: "sonnet",
      dryRun: false,
    });
  });

  test("reads every option", () => {
    expect(
      parseBenchArgs([
        "--base=abc",
        "--model=opus,sonnet",
        "--problems=1-a,2-b",
        "--rounds=3",
        "--limit-usd=12.5",
        "--judge-model=haiku",
        "--dry-run",
      ]),
    ).toEqual({
      kind: "compare",
      base: "abc",
      models: ["opus", "sonnet"],
      problems: ["1-a", "2-b"],
      rounds: 3,
      limitUsd: 12.5,
      judgeModel: "haiku",
      dryRun: true,
    });
  });

  test("uses one model for both sides", () => {
    expect(parseBenchArgs(["--model", "opus"])).toMatchObject({
      models: ["opus", "opus"],
    });
  });

  test("reads all as every problem", () => {
    expect(parseBenchArgs(["--problems", "all"])).toMatchObject({
      problems: "all",
    });
  });

  test("reads the file to tally", () => {
    expect(parseBenchArgs(["--tally", "result.json"])).toEqual({
      kind: "tally",
      file: "result.json",
    });
  });

  test.each([
    [["--model", "gpt"]],
    [["--model", "opus,sonnet,haiku"]],
    [["--model", "opus,"]],
    [["--judge-model", "gpt"]],
    [["--rounds", "0"]],
    [["--rounds", "1.5"]],
    [["--limit-usd", "0"]],
    [["--limit-usd", "many"]],
    [["--unknown"]],
    [["--tally", "result.json", "--dry-run"]],
  ])("rejects %p", (argv) => {
    expect(() => parseBenchArgs(argv)).toThrow();
  });
});
