import { describe, expect, test } from "bun:test";

import {
  CLAUDE_MD_LIMITS,
  CLAUDE_MD_PATH,
  claudeMdFileViolations,
  type ClaudeMdParts,
  existingInstructionPath,
  finishClaudeMd,
  renderClaudeMd,
} from "@/server/domain/claude-md";

const PARTS: ClaudeMdParts = {
  language: "ja",
  overview: "商品の在庫を管理する API です。",
  commands: [{ purpose: "テストを流す", run: "bun test" }],
  conventions: ["日付は UTC で持つ。"],
  pointers: [{ path: "docs", about: "設計の文書" }],
};

const PATHS = new Set(["package.json", "src/main.ts", "docs/guide.md"]);

function finish(change: Partial<ClaudeMdParts>, paths = PATHS): string | null {
  return finishClaudeMd({ ...PARTS, ...change }, paths, "store");
}

// 規約を1つだけ変えた案を仕上げ、その文が残ったかを答える。
function keepsConvention(sentence: string): boolean {
  const text = finish({ conventions: [sentence, "残る文。"] });
  return text !== null && text.includes(`- ${sentence}\n`);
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

describe("finishClaudeMd", () => {
  test("returns null without parts", () => {
    expect(finishClaudeMd(null, PATHS, "store")).toBe(null);
  });

  test.each(["CLAUDE.md", "agents.md", ".claude/CLAUDE.md"])(
    "returns null when %s exists",
    (path) => {
      expect(finish({}, new Set([...PATHS, path]))).toBe(null);
    },
  );

  test("keeps a valid draft", () => {
    expect(finish({})).toBe(renderClaudeMd(PARTS, "store"));
  });

  describe("sentences", () => {
    test("turns line breaks into spaces", () => {
      expect(finish({ overview: "一行目\n二行目\r\n三行目" })).toContain(
        "一行目 二行目 三行目\n",
      );
    });

    test("trims the ends", () => {
      expect(finish({ overview: "  前後の空白。  " })).toContain(
        "\n\n前後の空白。\n",
      );
    });

    test("drops an empty sentence", () => {
      expect(keepsConvention("   ")).toBe(false);
    });

    test("keeps a sentence of the limit length", () => {
      expect(
        keepsConvention("あ".repeat(CLAUDE_MD_LIMITS.conventionLength)),
      ).toBe(true);
    });

    test("drops a sentence over the limit length", () => {
      expect(
        keepsConvention("あ".repeat(CLAUDE_MD_LIMITS.conventionLength + 1)),
      ).toBe(false);
    });

    test.each([
      ["a zero width space", "見えない​文字"],
      ["a right to left override", "向き‮の制御"],
      ["a tag character", "タグ\u{E0041}の文字"],
      ["a variation selector", "異体字️の選択子"],
      ["a tab", "タブ\tの文字"],
      ["an emoji", "絵文字\u{1F600}の文"],
      ["a Latin letter with an accent", "café の話"],
    ])("drops a sentence with %s", (_, sentence) => {
      expect(keepsConvention(sentence)).toBe(false);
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
    ])("drops a sentence with %s", (_, codePoint) => {
      expect(keepsConvention(`前${String.fromCodePoint(codePoint)}後`)).toBe(
        false,
      );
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
    ])("keeps a sentence with %s", (_, codePoint) => {
      expect(keepsConvention(`前${String.fromCodePoint(codePoint)}後`)).toBe(
        true,
      );
    });

    test.each([
      ["hiragana and kanji", "日付は、ひらがなと漢字で書く。"],
      ["katakana", "カタカナ・ｶﾀｶﾅ"],
      ["CJK punctuation", "「括弧」と、句点。"],
      ["fullwidth forms", "全角（括弧）！"],
      ["ASCII", "Use UTC dates (see `src/time.ts`)."],
    ])("keeps %s", (_, sentence) => {
      expect(keepsConvention(sentence)).toBe(true);
    });

    test.each([
      ["curly double quotes", "“引用”と書く。", '"引用"と書く。'],
      ["curly single quotes", "‘a’ と書く。", "'a' と書く。"],
      ["an en dash", "a–b の範囲。", "a-b の範囲。"],
      ["an em dash", "a—b の意味。", "a-b の意味。"],
      ["a horizontal ellipsis", "続きは…別の章。", "続きは...別の章。"],
      ["a non-breaking space", "a\u00A0b と書く。", "a b と書く。"],
    ])("turns %s into ASCII", (_, sentence, expected) => {
      expect(finish({ conventions: [sentence] })).toContain(`- ${expected}\n`);
    });

    test("counts the length after the typographic punctuation is turned into ASCII", () => {
      expect(
        keepsConvention(
          `${"あ".repeat(CLAUDE_MD_LIMITS.conventionLength - 1)}…`,
        ),
      ).toBe(false);
    });

    test("keeps a sentence that fits the limit after the turning", () => {
      const head = "あ".repeat(CLAUDE_MD_LIMITS.conventionLength - 3);
      expect(finish({ conventions: [`${head}…`] })).toContain(`- ${head}...\n`);
    });

    test("drops a sentence that starts with a dash after the turning", () => {
      expect(keepsConvention("— 項目")).toBe(false);
    });

    test("drops a sentence with a backslash", () => {
      expect(keepsConvention("パスは a\\b と書く。")).toBe(false);
    });

    test.each([
      ["a scheme", "詳しくは https://example.com を見る。"],
      ["a protocol-relative URL", "詳しくは //example.com を見る。"],
      ["a www host", "詳しくは www.example.com を見る。"],
      ["an upper case www host", "詳しくは WWW.example.com を見る。"],
      ["a link destination", "詳しくは [ここ](x) を見る。"],
      ["a link inside a code span", "詳しくは `//example.com` を見る。"],
    ])("drops a sentence with %s", (_, sentence) => {
      expect(keepsConvention(sentence)).toBe(false);
    });

    test("keeps a sentence with www and no dot", () => {
      expect(keepsConvention("`www` の名前で呼ぶ。")).toBe(true);
    });

    test("drops a sentence with an odd number of backticks", () => {
      expect(keepsConvention("`bun test を流す。")).toBe(false);
    });

    test("drops a sentence with two backticks in a row", () => {
      expect(keepsConvention("``bun test`` を流す。")).toBe(false);
    });

    test("keeps a sentence with a paired code span", () => {
      expect(keepsConvention("`bun test` を流す。")).toBe(true);
    });

    test("drops an at sign outside a code span", () => {
      expect(keepsConvention("担当は @org/team に聞く。")).toBe(false);
    });

    test("drops an angle bracket outside a code span", () => {
      expect(keepsConvention("<div> を使わない。")).toBe(false);
    });

    test("keeps an at sign inside a code span", () => {
      expect(keepsConvention("`@org/pkg` を使う。")).toBe(true);
    });

    test("keeps an angle bracket inside a code span", () => {
      expect(keepsConvention("型は `Array<string>` と書く。")).toBe(true);
    });

    test("drops an at sign after a code span", () => {
      expect(keepsConvention("`a` と @b")).toBe(false);
    });

    test.each([
      "# 見出し",
      "- 項目",
      "* 項目",
      "+ 項目",
      "> 引用",
      "| 表",
      "~~~",
      "___",
      "===",
    ])("drops a sentence that starts with %s", (sentence) => {
      expect(keepsConvention(sentence)).toBe(false);
    });

    test.each(["1. 手順", "12) 手順"])(
      "drops a numbered line (%s)",
      (sentence) => {
        expect(keepsConvention(sentence)).toBe(false);
      },
    );

    test("keeps a sentence that starts with a number", () => {
      expect(keepsConvention("2024 年から UTC にした。")).toBe(true);
    });

    test("keeps a marker in the middle of a sentence", () => {
      expect(keepsConvention("手順は a - b の順。")).toBe(true);
    });

    test("keeps a marker that only starts a later line", () => {
      expect(finish({ conventions: ["前置き\n# 見出し"] })).toContain(
        "- 前置き # 見出し\n",
      );
    });
  });

  describe("overview", () => {
    test("omits the overview paragraph when the overview is dropped", () => {
      expect(finish({ overview: "# 見出し" })).toBe(
        renderClaudeMd({ ...PARTS, overview: null }, "store"),
      );
    });

    test("omits the overview paragraph when the overview is over the limit", () => {
      expect(
        finish({ overview: "あ".repeat(CLAUDE_MD_LIMITS.overviewLength + 1) }),
      ).toBe(renderClaudeMd({ ...PARTS, overview: null }, "store"));
    });

    test("returns null when the overview is dropped and nothing else is left", () => {
      expect(
        finish({ overview: "# 見出し", commands: [], conventions: [] }),
      ).toBe(null);
    });

    test("returns null when only the overview is left", () => {
      expect(finish({ commands: [], conventions: [] })).toBe(null);
    });

    test("keeps an overview of the limit length", () => {
      expect(
        finish({ overview: "あ".repeat(CLAUDE_MD_LIMITS.overviewLength) }),
      ).toContain("あ".repeat(CLAUDE_MD_LIMITS.overviewLength));
    });
  });

  describe("commands", () => {
    test("drops a command with a shell symbol", () => {
      expect(
        finish({
          commands: [
            { purpose: "危ない", run: "bun test | tee out" },
            { purpose: "安全", run: "bun lint" },
          ],
        }),
      ).not.toContain("tee");
    });

    test("keeps the other commands", () => {
      expect(
        finish({
          commands: [
            { purpose: "危ない", run: "bun test | tee out" },
            { purpose: "安全", run: "bun lint" },
          ],
        }),
      ).toContain("- 安全: `bun lint`\n");
    });

    test("drops a command with a non-ASCII character", () => {
      expect(
        finish({
          commands: [{ purpose: "日本語", run: "echo あ" }],
          conventions: [],
        }),
      ).toBe(null);
    });

    test("drops a blank command", () => {
      expect(
        finish({
          commands: [{ purpose: "空", run: "   " }],
          conventions: [],
        }),
      ).toBe(null);
    });

    test("drops a command over the config limit", () => {
      expect(
        finish({
          commands: [{ purpose: "長い", run: `bun ${"a".repeat(200)}` }],
          conventions: [],
        }),
      ).toBe(null);
    });

    test("drops a command with a URL", () => {
      expect(
        finish({
          commands: [{ purpose: "取得", run: "curl http://example.com" }],
          conventions: [],
        }),
      ).toBe(null);
    });

    test("drops a command whose purpose is dropped", () => {
      expect(
        finish({
          commands: [{ purpose: "# 見出し", run: "bun test" }],
          conventions: [],
        }),
      ).toBe(null);
    });

    test("drops a purpose over the limit", () => {
      expect(
        finish({
          commands: [
            {
              purpose: "あ".repeat(CLAUDE_MD_LIMITS.purposeLength + 1),
              run: "bun test",
            },
          ],
          conventions: [],
        }),
      ).toBe(null);
    });
  });

  describe("pointers", () => {
    test("keeps a tracked file", () => {
      expect(
        finish({ pointers: [{ path: "package.json", about: "依存" }] }),
      ).toContain("- `package.json`: 依存\n");
    });

    test("keeps a folder", () => {
      expect(finish({ pointers: [{ path: "src", about: "実装" }] })).toContain(
        "- `src`: 実装\n",
      );
    });

    test("keeps a folder with a trailing slash", () => {
      expect(finish({ pointers: [{ path: "src/", about: "実装" }] })).toContain(
        "- `src/`: 実装\n",
      );
    });

    test("drops a path that is not tracked", () => {
      expect(
        finish({ pointers: [{ path: "missing.md", about: "ない" }] }),
      ).not.toContain("missing.md");
    });

    test("drops a path that only shares a name prefix with a folder", () => {
      expect(
        finish({ pointers: [{ path: "sr", about: "前置きだけ" }] }),
      ).not.toContain("`sr`");
    });

    test("drops a path with a character outside the allowed set", () => {
      const paths = new Set([...PATHS, "docs/​x.md"]);
      expect(
        finish({ pointers: [{ path: "docs/​x.md", about: "x" }] }, paths),
      ).not.toContain("x.md");
    });

    test("drops a pointer whose about is dropped", () => {
      expect(
        finish({ pointers: [{ path: "src", about: "# 見出し" }] }),
      ).not.toContain("`src`");
    });

    test("omits the section when every pointer is dropped", () => {
      expect(
        finish({ pointers: [{ path: "missing.md", about: "ない" }] }),
      ).not.toContain("## 参照先");
    });

    test("keeps the draft when only the pointers are dropped", () => {
      expect(
        finish({ pointers: [{ path: "missing.md", about: "ない" }] }),
      ).not.toBe(null);
    });
  });

  describe("limits", () => {
    test("cuts the commands from the end", () => {
      const commands = Array.from(
        { length: CLAUDE_MD_LIMITS.commands + 1 },
        (_, index) => ({ purpose: `手順${index}`, run: `bun run s${index}` }),
      );
      expect(finish({ commands })).not.toContain(
        `bun run s${CLAUDE_MD_LIMITS.commands}`,
      );
    });

    test("keeps the commands up to the limit", () => {
      const commands = Array.from(
        { length: CLAUDE_MD_LIMITS.commands + 1 },
        (_, index) => ({ purpose: `手順${index}`, run: `bun run s${index}` }),
      );
      expect(finish({ commands })).toContain(
        `bun run s${CLAUDE_MD_LIMITS.commands - 1}`,
      );
    });

    test("counts the commands after dropping the bad ones", () => {
      const commands = [
        { purpose: "危ない", run: "a | b" },
        ...Array.from({ length: CLAUDE_MD_LIMITS.commands }, (_, index) => ({
          purpose: `手順${index}`,
          run: `bun run s${index}`,
        })),
      ];
      expect(finish({ commands })).toContain(
        `bun run s${CLAUDE_MD_LIMITS.commands - 1}`,
      );
    });

    test("cuts the conventions from the end", () => {
      const conventions = Array.from(
        { length: CLAUDE_MD_LIMITS.conventions + 1 },
        (_, index) => `決まり${index}。`,
      );
      expect(finish({ conventions })).not.toContain(
        `決まり${CLAUDE_MD_LIMITS.conventions}。`,
      );
    });

    test("cuts the pointers from the end", () => {
      const pointers = Array.from(
        { length: CLAUDE_MD_LIMITS.pointers + 1 },
        (_, index) => ({ path: `src/p${index}.ts`, about: `場所${index}` }),
      );
      const paths = new Set(pointers.map((pointer) => pointer.path));
      expect(finish({ pointers }, paths)).not.toContain(
        `場所${CLAUDE_MD_LIMITS.pointers}`,
      );
    });
  });

  describe("work", () => {
    // 読むと投げる欄を持つ、件数の上限の後ろの行。調べていれば、仕上げが投げる。
    const TRAP = "examined after the limit";

    test("does not examine the commands after the limit is filled", () => {
      const commands = [
        ...Array.from({ length: CLAUDE_MD_LIMITS.commands }, (_, index) => ({
          purpose: `手順${index}`,
          run: `bun run s${index}`,
        })),
        {
          purpose: "罠",
          get run(): string {
            throw new Error(TRAP);
          },
        },
      ];
      expect(() => finish({ commands })).not.toThrow();
    });

    test("does not examine the pointers after the limit is filled", () => {
      const pointers = [
        ...Array.from({ length: CLAUDE_MD_LIMITS.pointers }, () => ({
          path: "src",
          about: "実装",
        })),
        {
          path: "src",
          get about(): string {
            throw new Error(TRAP);
          },
        },
      ];
      expect(() => finish({ pointers })).not.toThrow();
    });

    // 追跡しているパスを読んだ回数を数える。
    function iterationsWith(pointerCount: number): number {
      let iterations = 0;
      class CountingSet extends Set<string> {
        override [Symbol.iterator](): SetIterator<string> {
          iterations += 1;
          return super[Symbol.iterator]();
        }
      }
      const pointers = Array.from({ length: pointerCount }, () => ({
        path: "docs",
        about: "場所",
      }));
      finish({ pointers }, new CountingSet(PATHS));
      return iterations;
    }

    test("reads the tracked paths as many times for ten pointers as for one", () => {
      expect(iterationsWith(10)).toBe(iterationsWith(1));
    });
  });

  describe("empty drafts", () => {
    test("returns null when commands and conventions are both empty", () => {
      expect(finish({ commands: [], conventions: [] })).toBe(null);
    });

    test("returns null when every command and convention is dropped", () => {
      expect(
        finish({
          commands: [{ purpose: "危ない", run: "a | b" }],
          conventions: ["# 見出し"],
        }),
      ).toBe(null);
    });

    test("keeps a draft with only conventions", () => {
      expect(finish({ commands: [] })).not.toBe(null);
    });

    test("keeps a draft with only commands", () => {
      expect(finish({ conventions: [] })).not.toBe(null);
    });
  });
});

describe("renderClaudeMd", () => {
  test("renders every section in Japanese", () => {
    expect(renderClaudeMd(PARTS, "store")).toBe(
      [
        "# store",
        "",
        "商品の在庫を管理する API です。",
        "",
        "## コマンド",
        "",
        "- テストを流す: `bun test`",
        "",
        "## 規約",
        "",
        "- 日付は UTC で持つ。",
        "",
        "## 参照先",
        "",
        "- `docs`: 設計の文書",
        "",
      ].join("\n"),
    );
  });

  test("renders the headings in English for a language other than ja", () => {
    expect(renderClaudeMd({ ...PARTS, language: "fr" }, "store")).toContain(
      "## Commands\n",
    );
  });

  test("renders every section in English", () => {
    expect(renderClaudeMd({ ...PARTS, language: "en" }, "store")).toBe(
      [
        "# store",
        "",
        "商品の在庫を管理する API です。",
        "",
        "## Commands",
        "",
        "- テストを流す: `bun test`",
        "",
        "## Conventions",
        "",
        "- 日付は UTC で持つ。",
        "",
        "## References",
        "",
        "- `docs`: 設計の文書",
        "",
      ].join("\n"),
    );
  });

  test("omits the empty sections", () => {
    expect(
      renderClaudeMd({ ...PARTS, commands: [], pointers: [] }, "store"),
    ).toBe(
      [
        "# store",
        "",
        "商品の在庫を管理する API です。",
        "",
        "## 規約",
        "",
        "- 日付は UTC で持つ。",
        "",
      ].join("\n"),
    );
  });

  test("omits the overview paragraph when the overview is null", () => {
    expect(
      renderClaudeMd(
        { ...PARTS, overview: null, commands: [], pointers: [] },
        "store",
      ),
    ).toBe(
      ["# store", "", "## 規約", "", "- 日付は UTC で持つ。", ""].join("\n"),
    );
  });

  test("wraps a command with a code span", () => {
    expect(
      renderClaudeMd(
        { ...PARTS, commands: [{ purpose: "x", run: "a `b`" }] },
        "store",
      ),
    ).toContain("- x: `` a `b` ``\n");
  });

  test("ends with exactly one line break", () => {
    expect(renderClaudeMd(PARTS, "store")).toMatch(/[^\n]\n$/);
  });
});

describe("claudeMdFileViolations", () => {
  // 案を組み立てた文は、案の決まりを守っている。
  const RENDERED = renderClaudeMd(
    { ...PARTS, overview: PARTS.overview },
    "store",
  );

  test("accepts what the factory itself renders from the parts", () => {
    expect(claudeMdFileViolations(RENDERED)).toEqual([]);
  });

  test("accepts the longest line that the parts allow", () => {
    const line = "あ".repeat(CLAUDE_MD_LIMITS.overviewLength);

    expect(claudeMdFileViolations(`# store\n\n${line}\n`)).toEqual([]);
  });

  test("reports a line that is longer than the longest sentence", () => {
    const line = "あ".repeat(CLAUDE_MD_LIMITS.overviewLength + 1);

    expect(claudeMdFileViolations(`# store\n\n${line}\n`)).toEqual([
      { rule: "line_too_long", lines: [3] },
    ]);
  });

  test("reports a file that has more lines than a rendered draft", () => {
    const text = Array.from({ length: 51 }, () => "- x").join("\n");

    expect(claudeMdFileViolations(text)).toEqual([
      { rule: "too_many_lines", max: 50 },
    ]);
  });

  test("accepts a file with as many lines as a rendered draft at most", () => {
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
});
