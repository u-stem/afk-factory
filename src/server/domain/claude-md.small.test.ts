import { describe, expect, test } from "bun:test";

import {
  CLAUDE_MD_LIMITS,
  CLAUDE_MD_PATH,
  claudeMdFileViolations,
  existingInstructionPath,
} from "@/server/domain/claude-md";

// 見出しの下の1行だけを持つ `CLAUDE.md` が、決まりを守っているかを答える。
function allowsLine(line: string): boolean {
  return claudeMdFileViolations(`# store\n${line}\n`).length === 0;
}

describe("CLAUDE_MD_PATH", () => {
  test("is the root CLAUDE.md", () => {
    expect(CLAUDE_MD_PATH).toBe("CLAUDE.md");
  });
});

describe("existingInstructionPath", () => {
  test.each(["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md"])(
    "finds %s",
    (path) => {
      expect(existingInstructionPath(["README.md", path])).toBe(path);
    },
  );

  test.each(["claude.md", "Claude.MD", ".CLAUDE/claude.md", "agents.MD"])(
    "ignores the case (%s)",
    (path) => {
      expect(existingInstructionPath([path])).toBe(path);
    },
  );

  test("returns null for a nested CLAUDE.md", () => {
    expect(existingInstructionPath(["sub/CLAUDE.md", "sub/AGENTS.md"])).toBe(
      null,
    );
  });

  test("returns null when no instruction file exists", () => {
    expect(existingInstructionPath(["README.md", "package.json"])).toBe(null);
  });

  test("reads a set of paths", () => {
    expect(existingInstructionPath(new Set(["AGENTS.md"]))).toBe("AGENTS.md");
  });
});

describe("claudeMdFileViolations", () => {
  test("accepts a file that follows the rules", () => {
    expect(
      claudeMdFileViolations(
        "# store\n\n商品の在庫を管理する API です。\n\n## コマンド\n\n- テストを流す: `bun test`\n",
      ),
    ).toEqual([]);
  });

  test("accepts the longest line", () => {
    const line = "あ".repeat(CLAUDE_MD_LIMITS.lineLength);

    expect(claudeMdFileViolations(`# store\n\n${line}\n`)).toEqual([]);
  });

  test("reports a line that is longer than the longest line", () => {
    const line = "あ".repeat(CLAUDE_MD_LIMITS.lineLength + 1);

    expect(claudeMdFileViolations(`# store\n\n${line}\n`)).toEqual([
      { rule: "line_too_long", lines: [3] },
    ]);
  });

  test("reports a file that has more lines than the limit", () => {
    const text = Array.from({ length: 51 }, () => "- x").join("\n");

    expect(claudeMdFileViolations(text)).toEqual([
      { rule: "too_many_lines", max: 50 },
    ]);
  });

  test("accepts a file with as many lines as the limit", () => {
    const text = Array.from({ length: 50 }, () => "- x").join("\n");

    expect(claudeMdFileViolations(text)).toEqual([]);
  });

  test.each([
    ["a character outside the allowed ones", "- 絵文字 😀", "character"],
    ["a backslash", "- a\\b", "backslash_or_link"],
    ["a URL", "- see https://example.com", "backslash_or_link"],
    ["a link", "- [x](docs/a.md)", "backslash_or_link"],
    ["an odd number of backticks", "- `bun test", "backticks"],
    ["a code fence", "```", "backticks"],
    ["an import outside code", "@docs/guide.md", "markup"],
    ["an angle bracket outside code", "- <b>bold</b>", "markup"],
  ] as const)("reports %s", (_case, line, rule) => {
    expect(claudeMdFileViolations(`# store\n${line}\n`)).toEqual([
      { rule, lines: [2] },
    ]);
  });

  test("accepts an at sign inside a code span", () => {
    expect(claudeMdFileViolations("# store\n- `@scope/pkg` を使う\n")).toEqual(
      [],
    );
  });

  test("lists the numbers of every line that breaks the same rule", () => {
    expect(claudeMdFileViolations("# store\n- `a\n- ok\n- `b\n")).toEqual([
      { rule: "backticks", lines: [2, 4] },
    ]);
  });

  test("does not report an empty line", () => {
    expect(claudeMdFileViolations("# store\n\n\n- ok\n")).toEqual([]);
  });

  test.each([
    ["a zero width space", "見えない\u200B文字"],
    ["a right to left override", "向き\u202Eの制御"],
    ["a tag character", "タグ\u{E0041}の文字"],
    ["a variation selector", "異体字\uFE0Fの選択子"],
    ["a tab", "タブ\tの文字"],
    ["an emoji", "絵文字\u{1F600}の文"],
    ["a Latin letter with an accent", "café の話"],
  ])("rejects a line with %s", (_, line) => {
    expect(allowsLine(`- ${line}`)).toBe(false);
  });

  test.each([
    ["U+3000 ideographic space", 0x3000],
    ["U+302A ideographic tone mark", 0x302a],
    ["U+303E ideographic variation indicator", 0x303e],
    ["U+303F ideographic half fill space", 0x303f],
    ["U+3040 unassigned", 0x3040],
    ["U+3097 unassigned", 0x3097],
    ["U+3099 combining voiced mark", 0x3099],
    ["U+FF00 unassigned", 0xff00],
    ["U+FFA0 halfwidth hangul filler", 0xffa0],
    ["U+FFBE halfwidth hangul letter", 0xffbe],
    ["U+FFE7 unassigned", 0xffe7],
    ["U+FFE8 halfwidth form", 0xffe8],
    ["U+FFEF unassigned", 0xffef],
  ])("rejects a line with %s", (_, codePoint) => {
    expect(allowsLine(`- 前${String.fromCodePoint(codePoint)}後`)).toBe(false);
  });

  test.each([
    ["U+3001 ideographic comma", 0x3001],
    ["U+3029 hangzhou numeral nine", 0x3029],
    ["U+3030 wavy dash", 0x3030],
    ["U+303D part alternation mark", 0x303d],
    ["U+3041 small a", 0x3041],
    ["U+3096 small ke", 0x3096],
    ["U+309B katakana-hiragana voiced mark", 0x309b],
    ["U+30FF katakana digraph koto", 0x30ff],
    ["U+FF01 fullwidth exclamation mark", 0xff01],
    ["U+FF9F halfwidth katakana semi-voiced mark", 0xff9f],
    ["U+FFE0 fullwidth cent sign", 0xffe0],
    ["U+FFE6 fullwidth won sign", 0xffe6],
  ])("accepts a line with %s", (_, codePoint) => {
    expect(allowsLine(`- 前${String.fromCodePoint(codePoint)}後`)).toBe(true);
  });

  test.each([
    ["hiragana and kanji", "日付は、ひらがなと漢字で書く。"],
    ["katakana", "カタカナ・ｶﾀｶﾅ"],
    ["CJK punctuation", "「括弧」と、句点。"],
    ["fullwidth forms", "全角（括弧）！"],
    ["ASCII", "Use UTC dates (see `src/time.ts`)."],
  ])("accepts %s", (_, line) => {
    expect(allowsLine(`- ${line}`)).toBe(true);
  });

  test.each([
    ["a scheme", "詳しくは https://example.com を見る。"],
    ["a protocol-relative URL", "詳しくは //example.com を見る。"],
    ["a www host", "詳しくは www.example.com を見る。"],
    ["an upper case www host", "詳しくは WWW.example.com を見る。"],
    ["a link destination", "詳しくは [ここ](x) を見る。"],
    ["a link inside a code span", "詳しくは `//example.com` を見る。"],
  ])("rejects a line with %s", (_, line) => {
    expect(allowsLine(`- ${line}`)).toBe(false);
  });

  test("accepts www without a dot", () => {
    expect(allowsLine("- `www` の名前で呼ぶ。")).toBe(true);
  });

  test("rejects two backticks in a row", () => {
    expect(allowsLine("- ``bun test`` を流す。")).toBe(false);
  });

  test("accepts a paired code span", () => {
    expect(allowsLine("- `bun test` を流す。")).toBe(true);
  });

  test("rejects an at sign outside a code span", () => {
    expect(allowsLine("- 担当は @org/team に聞く。")).toBe(false);
  });

  test("rejects an angle bracket outside a code span", () => {
    expect(allowsLine("- <div> を使わない。")).toBe(false);
  });

  test("accepts an angle bracket inside a code span", () => {
    expect(allowsLine("- 型は `Array<string>` と書く。")).toBe(true);
  });

  test("rejects an at sign after a code span", () => {
    expect(allowsLine("- `a` と @b")).toBe(false);
  });
});
