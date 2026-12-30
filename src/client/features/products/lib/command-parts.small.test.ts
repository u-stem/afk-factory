import { describe, expect, test } from "bun:test";

import { stripControl } from "@/cli/lib/text";
import {
  commandParts,
  hasUnclearCharacter,
} from "@/client/features/products/lib/command-parts";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

describe("hasUnclearCharacter", () => {
  test.each([
    ["bun\u{200b} audit", true],
    ["bun\u{fffc} audit", true],
    ["bun audit", false],
    ["echo U+200B", false],
  ])("tells for %j: %p", (command, expected) => {
    expect(hasUnclearCharacter(command)).toBe(expected);
  });
});

describe("commandParts", () => {
  test("keeps an ordinary command whole", () => {
    const command = "bun audit --level=高 |\n\tgrep 'é😀'";
    expect(commandParts(command)).toEqual([{ kind: "text", text: command }]);
  });

  test("has no part for an empty line", () => {
    expect(commandParts("")).toEqual([]);
  });

  test("splits at each character that cannot be seen", () => {
    expect(commandParts("a\u{202e}\u{200b}b\u{e0041}")).toEqual([
      { kind: "text", text: "a" },
      { kind: "code", text: "U+202E" },
      { kind: "code", text: "U+200B" },
      { kind: "text", text: "b" },
      { kind: "code", text: "U+E0041" },
    ]);
  });

  test.each([
    ["\0", "U+0000"],
    ["\r", "U+000D"],
    ["\u{a0}", "U+00A0"],
    ["\u{34f}", "U+034F"],
    ["\u{2028}", "U+2028"],
    ["\u{2800}", "U+2800"],
    ["\u{3000}", "U+3000"],
    ["\u{3164}", "U+3164"],
    ["\u{e000}", "U+E000"],
    ["\u{fa2e}", "U+FA2E"],
    ["\u{fa2f}", "U+FA2F"],
    ["\u{fe0f}", "U+FE0F"],
    ["\u{fffc}", "U+FFFC"],
    ["\u{d800}", "U+D800"],
  ])("shows %j as %s", (char, code) => {
    expect(commandParts(char)).toEqual([{ kind: "code", text: code }]);
  });

  // 見えない文字の一覧は、除く側(サーバーと CLI)にもある。除かれる文字を、ここで見落とさない。
  test("shows every character that the server or the CLI strips as invisible", () => {
    const missed: string[] = [];
    for (let point = 0; point <= 0x10ffff; point += 1) {
      const char = String.fromCodePoint(point);
      const stripped =
        stripInvisibleCharacters(char) !== char || stripControl(char) !== char;
      if (stripped && commandParts(char)[0]?.kind !== "code") {
        missed.push(point.toString(16));
      }
    }
    expect(missed).toEqual([]);
  });
});
