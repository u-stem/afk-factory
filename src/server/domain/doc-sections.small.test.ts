import { describe, expect, test } from "bun:test";

import { headingAnchor } from "@/client/features/docs/lib/doc-text";
import {
  DOC_LIMITS,
  docHeadingAnchor,
  type DocSection,
  searchDocSections,
  splitDocSections,
} from "@/server/domain/doc-sections";

const MARKDOWN = [
  "# 上限",
  "",
  "いつ止まるか。",
  "",
  "## 金額の上限",
  "",
  "1回の実行は、金額で止まる。",
  "",
  "```sh",
  "# これは見出しではない",
  "```",
  "",
  "### 変え方",
  "",
  "設定で変える。",
  "",
  "#### 細かい話",
  "",
  "## `時間` の上限",
  "",
  "時間で止まる。",
].join("\n");

const SECTIONS = splitDocSections("factory/limits.md", MARKDOWN);

function section(overrides: Partial<DocSection>): DocSection {
  return {
    id: "reference/a.md#a",
    file: "reference/a.md",
    trail: ["題", "見出し"],
    level: 2,
    anchor: "a",
    body: "本文",
    ...overrides,
  };
}

describe("splitDocSections", () => {
  test("splits at the headings of the first three levels", () => {
    expect(SECTIONS.map(({ id }) => id)).toEqual([
      "factory/limits.md#上限",
      "factory/limits.md#金額の上限",
      "factory/limits.md#変え方",
      "factory/limits.md#時間-の上限",
    ]);
  });

  test("keeps the headings above a section", () => {
    expect(SECTIONS[2]?.trail).toEqual(["上限", "金額の上限", "変え方"]);
  });

  test("drops the headings of the section before from the trail", () => {
    expect(SECTIONS[3]?.trail).toEqual(["上限", "時間 の上限"]);
  });

  test("keeps a line in a code block that looks like a heading", () => {
    expect(SECTIONS[1]?.body).toContain("# これは見出しではない");
  });

  test("keeps a deeper heading in the body", () => {
    expect(SECTIONS[2]?.body).toBe("設定で変える。\n\n#### 細かい話");
  });

  test("makes the text before the first heading a section of its own", () => {
    expect(splitDocSections("reference/a.md", "前置き\n# 題")[0]).toEqual({
      id: "reference/a.md",
      file: "reference/a.md",
      trail: [],
      level: 0,
      anchor: "",
      body: "前置き",
    });
  });

  test("numbers a heading that appears again", () => {
    expect(
      splitDocSections("reference/a.md", "## 例\n## 例\n## 例").map(
        ({ anchor }) => anchor,
      ),
    ).toEqual(["例", "例-1", "例-2"]);
  });
});

describe("docHeadingAnchor", () => {
  test.each([
    "始まらないとき",
    "`afkctl` の使い方",
    "CLI と MCP を、入れる(2つ)",
    "A_b-c 1.2",
  ])("gives the anchor that the screen gives (%s)", (heading) => {
    expect(docHeadingAnchor(heading)).toBe(headingAnchor(heading));
  });
});

describe("searchDocSections", () => {
  test("returns the sections that hold every word", () => {
    expect(
      searchDocSections(SECTIONS, "金額　実行").map(({ id }) => id),
    ).toEqual(["factory/limits.md#金額の上限"]);
  });

  test("puts the sections whose heading has the word first", () => {
    const sections = [
      section({ id: "body", trail: ["ほか"], body: "通知の話" }),
      section({ id: "heading", trail: ["通知"], body: "" }),
    ];

    expect(searchDocSections(sections, "通知").map(({ id }) => id)).toEqual([
      "heading",
      "body",
    ]);
  });

  test("finds a word of a heading above the section", () => {
    expect(
      searchDocSections(SECTIONS, "金額 設定").map(({ id }) => id),
    ).toEqual(["factory/limits.md#変え方"]);
  });

  test("ignores the case", () => {
    expect(
      searchDocSections([section({ body: "Uses MCP" })], "mcp"),
    ).toHaveLength(1);
  });

  test("finds nothing for an empty query", () => {
    expect(searchDocSections(SECTIONS, "  ")).toEqual([]);
  });

  test("stops at the limit", () => {
    const many = Array.from({ length: DOC_LIMITS.hits + 1 }, () => section({}));

    expect(searchDocSections(many, "本文")).toHaveLength(DOC_LIMITS.hits);
  });

  test("finds a word in the text before the first heading", () => {
    expect(
      searchDocSections([section({ trail: [], body: "前置き" })], "前置き"),
    ).toEqual([{ id: "reference/a.md#a", heading: "", excerpt: "前置き" }]);
  });

  test("shows the text around the word", () => {
    const body = `${"前".repeat(100)}通知${"後".repeat(300)}`;

    expect(searchDocSections([section({ body })], "通知")[0]?.excerpt).toBe(
      `…${"前".repeat(60)}通知${"後".repeat(138)}…`,
    );
  });

  test("shows the head of the body when only a heading has the word", () => {
    expect(
      searchDocSections(
        [section({ trail: ["通知"], body: "一行目\n\n二行目" })],
        "通知",
      )[0]?.excerpt,
    ).toBe("一行目 二行目");
  });
});
