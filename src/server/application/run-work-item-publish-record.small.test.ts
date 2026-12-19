import { describe, expect, test } from "bun:test";

import {
  fakeContext,
  HEAD,
} from "@/server/application/run-work-item-context.test-support";
import {
  factoryRecord,
  proseBeforeRecord,
  recordHasDependencySection,
  withRecord,
  withRefreshedProse,
} from "@/server/application/run-work-item-publish";
import type { Verified } from "@/server/application/run-work-item-verify";
import { NO_DEPENDENCY_CHECK } from "@/server/domain/added-dependencies";
import type { ReviewFlag } from "@/server/domain/review-flags";

const NOW = new Date("2026-12-09T09:00:00.000Z");

const VERIFIED: Verified = {
  fixCount: 0,
  commits: HEAD,
  head: HEAD,
  config: { checks: [], protectedPaths: [] },
};

// リポジトリが書けるパスのうち、記録の構造として読まれうるもの。
const HOSTILE_PATHS = [
  ["a closing tag", "docs/</details>/a.md"],
  ["a closing tag in capitals", "docs/</DETAILS>/a.md"],
  ["a closing tag with a space", "docs/</details >/a.md"],
  ["an opening tag", "docs/<details>/a.md"],
  [
    "the start of the record",
    "docs/<details>\n\n<summary>ファクトリーの記録</summary>/a.md",
  ],
  ["an angle bracket", "docs/a>b.md"],
] as const;

function flagged(...paths: string[]): ReviewFlag[] {
  return [{ kind: "protected_paths", reason: "理由", paths }];
}

function recordOf(
  options: {
    readonly flags?: readonly ReviewFlag[];
    readonly checkName?: string;
    readonly extensionName?: string;
  } = {},
): string {
  const context = fakeContext(NOW, {
    record:
      options.extensionName === undefined
        ? []
        : [
            {
              kind: "mcp",
              name: options.extensionName,
              stage: "product",
              sha: null,
            },
          ],
  });
  const verified: Verified = {
    ...VERIFIED,
    config: {
      checks:
        options.checkName === undefined
          ? []
          : [{ name: options.checkName, run: "true" }],
      protectedPaths: [],
    },
  };
  return factoryRecord(
    context,
    verified,
    options.flags ?? [],
    undefined,
    NO_DEPENDENCY_CHECK,
  );
}

// 閉じるタグの数。大文字小文字と、タグの中の空白を区別しない。
function closingTags(text: string): number {
  return text.match(/<\/details\s*>/gi)?.length ?? 0;
}

describe("factoryRecord", () => {
  test.each(HOSTILE_PATHS)(
    "does not write a changed path that holds %s",
    (_case, path) => {
      expect(recordOf({ flags: flagged(path) })).not.toContain(path);
    },
  );

  test.each(HOSTILE_PATHS)(
    "keeps one closing tag when a changed path holds %s",
    (_case, path) => {
      expect(closingTags(recordOf({ flags: flagged(path) }))).toBe(1);
    },
  );

  test("writes a fixed text in place of a path that cannot be written", () => {
    expect(recordOf({ flags: flagged("a/</details>/b.md") })).toContain(
      "理由: 表示できないパス",
    );
  });

  test("still writes the other paths of the same flag", () => {
    expect(
      recordOf({ flags: flagged("a/</details>/b.md", "src/ok.ts") }),
    ).toContain("表示できないパス, `src/ok.ts`");
  });

  test("writes a plain path in a code span", () => {
    expect(recordOf({ flags: flagged("src/ok.ts") })).toContain(
      "理由: `src/ok.ts`",
    );
  });

  test("does not write a name of an extension that holds a closing tag", () => {
    expect(recordOf({ extensionName: "x</details>y" })).not.toContain(
      "x</details>y",
    );
  });

  test("keeps one closing tag when a name of an extension holds one", () => {
    expect(closingTags(recordOf({ extensionName: "x</details>y" }))).toBe(1);
  });

  test("writes a fixed text in place of a name of an extension that cannot be written", () => {
    expect(recordOf({ extensionName: "x</details>y" })).toContain(
      "mcp: 表示できない名前（product）",
    );
  });

  test("does not write a name of a check that holds a closing tag", () => {
    expect(recordOf({ checkName: "t</details>" })).not.toContain("t</details>");
  });

  test("writes a fixed text in place of a name of a check that cannot be written", () => {
    expect(recordOf({ checkName: "t</details>" })).toContain(
      "表示できない名前: 通った",
    );
  });
});

describe("withRecord", () => {
  const NEW = recordOf({ flags: flagged("src/new.ts") });

  test.each(HOSTILE_PATHS)(
    "replaces the whole record whose changed path held %s",
    (_case, path) => {
      const old = recordOf({ flags: flagged(path) });

      expect(withRecord(`本文\n\n${old}\n\n追記`, NEW, [])).toBe(
        `本文\n\n${NEW}\n\n追記`,
      );
    },
  );
});

// この修正の前に書いた記録。パスの中の `<` と `>` を、そのまま書いてある。
function oldRecord(path: string, lineBreak = "\n"): string {
  return [
    "<details>",
    "<summary>ファクトリーの記録（人の確認が要る変更あり）</summary>",
    "#### 人の確認が要る変更",
    `- 理由: \`${path}\``,
    "#### 足した依存",
    "- `left-pad`: npm のレジストリにない",
    "#### 検証",
    "- 直した回数: 0",
    "</details>",
  ].join(`${lineBreak}${lineBreak}`);
}

describe("a record that was written before the paths were hidden", () => {
  const NEW = recordOf({ flags: flagged("src/new.ts") });

  test("is replaced as a whole when a path holds a closing tag", () => {
    const body = `本文\n\n${oldRecord("docs/</details>/a.md")}\n\n追記`;

    expect(withRecord(body, NEW, [])).toBe(`本文\n\n${NEW}\n\n追記`);
  });

  test("is replaced as a whole when the line breaks are CRLF", () => {
    const body = `本文\r\n\r\n${oldRecord("docs/</details>/a.md", "\r\n")}\r\n\r\n追記`;

    expect(withRecord(body, NEW, [])).toBe(`本文\r\n\r\n${NEW}\r\n\r\n追記`);
  });

  test("is replaced up to the first closing tag when none stands at the start of a line", () => {
    const body =
      "本文\n\n<details>\n\n<summary>ファクトリーの記録</summary></details>追記";

    expect(withRecord(body, NEW, [])).toBe(`本文\n\n${NEW}追記`);
  });

  test("still shows its dependency section to the check for it", () => {
    expect(recordHasDependencySection(oldRecord("docs/</details>/a.md"))).toBe(
      true,
    );
  });

  test("is replaced as a whole by the rewrite that also replaces the text above it", () => {
    const body = `古い文\n\n${oldRecord("docs/</details>/a.md")}\n\n追記`;

    expect(
      withRefreshedProse(
        body,
        { copies: ["古い文"], prose: "新しい文" },
        { replaced: NEW, kept: "kept" },
        [],
      ).body,
    ).toBe(`新しい文\n\n${NEW}\n\n追記`);
  });
});

describe("proseBeforeRecord", () => {
  const RECORD = recordOf();

  test("returns the text before the record", () => {
    expect(proseBeforeRecord(`本文\n\n${RECORD}\n\n追記`)).toBe("本文\n\n");
  });

  test("returns the whole body when it has no record", () => {
    expect(proseBeforeRecord("本文だけ")).toBe("本文だけ");
  });

  test("cuts at the last record when the body holds two", () => {
    expect(proseBeforeRecord(`${RECORD}\n\n中\n\n${RECORD}`)).toBe(
      `${RECORD}\n\n中\n\n`,
    );
  });

  test("cuts at the record whose line breaks are CRLF", () => {
    expect(
      proseBeforeRecord(`本文\r\n\r\n${RECORD.replaceAll("\n", "\r\n")}`),
    ).toBe("本文\r\n\r\n");
  });
});
