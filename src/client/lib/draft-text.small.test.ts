import { describe, expect, test } from "bun:test";

import {
  checkOutput,
  commandNoteParts,
  excludedNoteParts,
  preparationLead,
  removedChecksParts,
  returnedNoticeSummary,
  truncatedPathsText,
} from "@/client/lib/draft-text";
import { code, codeAfterBreak, plain } from "@/client/lib/text-parts";

describe("preparationLead", () => {
  test("names only the config file without a CLAUDE.md draft", () => {
    expect(preparationLead(false)).toEqual([
      plain("エージェントがリポジトリを読んで作った "),
      code(".afk-factory/config.json"),
      plain(
        " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
      ),
    ]);
  });

  test("names both files with a CLAUDE.md draft", () => {
    expect(preparationLead(true)).toEqual([
      plain("エージェントがリポジトリを読んで作った "),
      code(".afk-factory/config.json"),
      plain(" と "),
      code("CLAUDE.md"),
      plain(
        " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
      ),
    ]);
  });
});

describe("commandNoteParts", () => {
  test("marks a command the person edited instead of giving a reason", () => {
    expect(
      commandNoteParts({ source: null, reason: null, edited: true }),
    ).toEqual([plain("直したもの")]);
  });

  test("says nothing without a reason", () => {
    expect(
      commandNoteParts({ source: null, reason: null, edited: false }),
    ).toEqual([]);
  });

  test("names the file and key, then the reason", () => {
    expect(
      commandNoteParts({
        source: { path: "package.json", key: "scripts.test" },
        reason: "テストを流すため",
        edited: false,
      }),
    ).toEqual([
      code("package.json"),
      plain(" の "),
      codeAfterBreak("scripts.test"),
      plain(" から"),
      plain("\u00a0· "),
      plain("テストを流すため"),
    ]);
  });

  test("names only the file when no key is given", () => {
    expect(
      commandNoteParts({
        source: { path: "bun.lock", key: null },
        reason: "依存",
        edited: false,
      }),
    ).toEqual([
      code("bun.lock"),
      plain(" から"),
      plain("\u00a0· "),
      plain("依存"),
    ]);
  });

  test("shows only the reason without a source", () => {
    expect(
      commandNoteParts({ source: null, reason: "依存", edited: false }),
    ).toEqual([plain("依存")]);
  });
});

describe("excludedNoteParts", () => {
  test("shows the agent's reason", () => {
    expect(
      excludedNoteParts({
        by: "agent",
        run: "x",
        reason: "secrets が要るため",
      }),
    ).toEqual([plain("secrets が要るため")]);
  });

  test.each([
    [
      "shell_symbols",
      "シェルの記号を含むので、ファクトリーが外しました。必要なら手で足してください。",
    ],
    [
      "no_op",
      "検証はコミット済みのきれいな作業ツリーで流れ、何も確かめないので、ファクトリーが外しました。",
    ],
  ] as const)("explains the factory's exclusion (%s)", (rule, text) => {
    expect(
      excludedNoteParts({ by: "factory", rule, run: "x", reason: "流れ" }),
    ).toEqual([plain(text)]);
  });
});

describe("removedChecksParts", () => {
  test("lists the removed checks in code", () => {
    expect(removedChecksParts(["test", "lint"])).toEqual([
      plain("消えた検証: "),
      code("test"),
      plain("、"),
      code("lint"),
    ]);
  });
});

describe("truncatedPathsText", () => {
  test("says only the first paths are listed", () => {
    expect(truncatedPathsText(20)).toBe("最初の 20 件だけを並べています。");
  });
});

describe("returnedNoticeSummary", () => {
  test("names the failed check", () => {
    expect(
      returnedNoticeSummary({
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "x",
      }),
    ).toEqual([
      plain("確かめで、検証 "),
      code("test"),
      plain(" が通りませんでした。"),
    ]);
  });

  test("names the phase of a failed setup command", () => {
    expect(
      returnedNoticeSummary({
        kind: "check_failed",
        phase: "setup",
        name: null,
        run: "bun install",
        outputTail: "x",
      }),
    ).toEqual([
      plain("確かめで、"),
      code("setup"),
      plain(" のコマンドが通りませんでした。"),
    ]);
  });

  test("says files were left behind", () => {
    expect(
      returnedNoticeSummary({
        kind: "leftover",
        phase: "checks",
        paths: ["a"],
        truncated: false,
      }),
    ).toEqual([
      plain("確かめで、"),
      code("checks"),
      plain(" の後に、作業ツリーに変更が残りました。"),
    ]);
  });

  test("says paths changed after the draft was made", () => {
    expect(
      returnedNoticeSummary({
        kind: "changed",
        paths: ["a"],
        truncated: false,
      }),
    ).toEqual([
      plain("案を作った後に、既定のブランチで次のパスが変わりました。"),
    ]);
  });
});

describe("checkOutput", () => {
  test("gives the output as it is", () => {
    expect(checkOutput("error: x\n")).toEqual({ output: "error: x\n" });
  });

  test("says there was no output for blank output", () => {
    expect(checkOutput(" \n")).toBe("no_output");
  });
});
