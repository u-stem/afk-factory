import { describe, expect, test } from "bun:test";

import { HOME_PLACEHOLDER, type LocalNames } from "@/server/domain/local-names";
import {
  createPostTextPreparer,
  preparePostText,
} from "@/server/infrastructure/markdown/post-text-preparer";

// 見えない文字と、行の区切り。ソースの上で見えなくならないよう、コードポイントで書く。
const ZERO_WIDTH = String.fromCodePoint(0x20_0b);
const BIDI_OVERRIDE = String.fromCodePoint(0x20_2e);
const BYTE_ORDER_MARK = String.fromCodePoint(0xfe_ff);
const TAG_CHARACTER = String.fromCodePoint(0xe_00_41);
const FILLER = String.fromCodePoint(0x31_64);
const SOFT_HYPHEN = String.fromCodePoint(0xad);
const ZERO_WIDTH_JOINER = String.fromCodePoint(0x20_0d);
const ZERO_WIDTH_NON_JOINER = String.fromCodePoint(0x20_0c);
const EMOJI_STYLE = String.fromCodePoint(0xfe_0f);
const LINE_SEPARATOR = String.fromCodePoint(0x20_28);
const NEXT_LINE = String.fromCodePoint(0x85);

const ADDRESS =
  "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd";
const OMITTED_SUGGESTION =
  "（変更の提案は、添付した画像への参照を含むので、省きました。）";

const names: LocalNames = {
  folders: [{ path: "/Users/alice", placeholder: HOME_PLACEHOLDER }],
  people: [],
  userName: "alice",
};

function text(input: string): string {
  return preparePostText(input, names).text;
}

describe("preparePostText", () => {
  test("keeps the Markdown that the agent wrote", () => {
    const markdown =
      "## Result\n\n- **bold** and `code`\n- [a link](https://e.com)\n\n```ts\nconst a = 1;\n```";
    expect(text(markdown)).toBe(markdown);
  });

  test("removes the images of a work item", () => {
    expect(
      text(
        "Before\n\n![shot](https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd)\n\nAfter",
      ),
    ).not.toMatch(/user-attachments|shot/);
  });

  test("removes the path of an image of a run, also when it is split by a hidden character", () => {
    expect(
      text(
        `See /Users/alice/.local/share/afktory/runs/01a2afe9-8f04-760a-bf67-019af4430f31/ima${ZERO_WIDTH}ges/image-1.png`,
      ),
    ).toBe("See");
  });

  test("keeps a suggestion block", () => {
    const markdown = "Use this.\n\n```suggestion\n  return 1;\n```";
    expect(text(markdown)).toBe(markdown);
  });

  test.each([
    [
      "a line with an image",
      `\`\`\`suggestion\nThe screen ![shot](${ADDRESS}) is shown\n\`\`\``,
    ],
    ["only an image", `\`\`\`suggestion\n![shot](${ADDRESS})\n\`\`\``],
    [
      "the path of an image of a run",
      "```suggestion\nSee ../images/image-1.png\n```",
    ],
    ["an address after its name", `\`\`\`suggestion ${ADDRESS}\na\n\`\`\``],
    ["no closing fence", `\`\`\`suggestion\n![shot](${ADDRESS})`],
  ])("replaces a suggestion block with a note: %s", (_case, block) => {
    expect(text(`Fix the typo.\n\n${block}`)).toBe(
      `Fix the typo.\n\n${OMITTED_SUGGESTION}`,
    );
  });

  test("replaces a suggestion block in a quote, and keeps the text around it", () => {
    expect(
      text(
        `> Before\n>\n> \`\`\`suggestion\n> ![shot](${ADDRESS})\n> \`\`\`\n>\n> After`,
      ),
    ).toBe(`> Before\n>\n> ${OMITTED_SUGGESTION}\n>\n> After`);
  });

  test("keeps a suggestion block without an image as it is, when the text around it has one", () => {
    const block = "```suggestion\nSee [shot] and [other].\n```";
    expect(
      text(`See ![shot].\n\n${block}\n\nAfter\n\n[shot]: ${ADDRESS}`),
    ).toBe(`See .\n\n${block}\n\nAfter`);
  });

  test("replaces only the suggestion block with an image", () => {
    const block = "```suggestion\n  return 1;\n```";
    expect(
      text(`${block}\n\n\`\`\`suggestion\n![shot](${ADDRESS})\n\`\`\``),
    ).toBe(`${block}\n\n${OMITTED_SUGGESTION}`);
  });

  test.each([
    ["tags", "<details>\n<summary>Fix</summary>"],
    ["a comment", "<!-- fix -->"],
    ["an open comment", "<!-- fix"],
    ["a paragraph", "<p>\nFix"],
  ])(
    "replaces a suggestion block with an image right after %s",
    (_case, html) => {
      const written = text(
        `${html}\n\`\`\`suggestion\nThe screen ![shot](${ADDRESS}) is shown\n\`\`\`\n</details>`,
      );
      expect([
        written.includes(OMITTED_SUGGESTION),
        written.includes("```"),
      ]).toEqual([true, false]);
    },
  );

  test("replaces every suggestion block with an image when tags hide many of them", () => {
    const hidden = `<details>\n\`\`\`suggestion\na ![shot](${ADDRESS}) b\n\`\`\`\n</details>`;
    const written = text(Array.from({ length: 5 }, () => hidden).join("\n"));
    expect([
      written.split(OMITTED_SUGGESTION).length - 1,
      written.includes("```"),
    ]).toEqual([5, false]);
  });

  test.each([
    ["a fence in it", "````suggestion\n```sh\nbun dev\n```", "````"],
    ["another kind of fence in it", "~~~suggestion\n```\na\n```", "~~~"],
    ["an empty line in it", "```suggestion\na\n", "```"],
  ])(
    "replaces the whole suggestion block that a tag hides: %s",
    (_case, opening, closing) => {
      const written = text(
        `<details>\n${opening}\n![shot](${ADDRESS})\n${closing}\n</details>`,
      );
      expect([
        written.includes(OMITTED_SUGGESTION),
        /`{3}|~{3}/.test(written),
      ]).toEqual([true, false]);
    },
  );

  test.each([
    ["an image tag", `<img src="${ADDRESS}" alt="x">`, ""],
    ["a link tag", `<a href="${ADDRESS}">See</a>\n`, "See\n"],
  ])(
    "removes %s before a suggestion block that a tag hides",
    (_case, tag, left) => {
      const block = "```suggestion\na\n```";
      expect(text(`<details>\n${tag.trimEnd()}\n${block}\n</details>`)).toBe(
        `&lt;details>\n${left}${block}\n&lt;/details>`,
      );
    },
  );

  test("keeps a suggestion block without an image right after a tag, when the text around it has one", () => {
    const block = "```suggestion\nSee [shot].\n```";
    expect(
      text(`<details>\n${block}\n</details>\n\n[shot]: ${ADDRESS}`),
    ).toContain(block);
  });

  test("removes an image from a title that looks like a suggestion block", () => {
    expect(
      preparePostText(`\`\`\`suggestion\na ${ADDRESS}\n\`\`\``, names, "inline")
        .text,
    ).not.toContain("user-attachments");
  });

  test("keeps a tab in code", () => {
    expect(text("```make\n\tcc a.c\n```")).toBe("```make\n\tcc a.c\n```");
  });

  test("keeps a link to another site", () => {
    expect(text("see https://example.com/a?b=c")).toBe(
      "see https://example.com/a?b=c",
    );
  });

  test("keeps a long text", () => {
    const long = "あ".repeat(5000);
    expect(text(long)).toBe(long);
  });

  test("keeps a hash reference", () => {
    expect(text("see #12 and owner/repo#3")).toBe("see #12 and owner/repo#3");
  });

  test("turns every kind of line break into a line feed", () => {
    expect(text(`a\r\nb\rc${LINE_SEPARATOR}d${NEXT_LINE}e`)).toBe(
      "a\nb\nc\nd\ne",
    );
  });

  test("keeps a tab", () => {
    expect(text("a\tb")).toBe("a\tb");
  });

  test.each([
    ["a zero-width space", ZERO_WIDTH],
    ["a bidi control", BIDI_OVERRIDE],
    ["a byte order mark", BYTE_ORDER_MARK],
    ["a tag character", TAG_CHARACTER],
    ["a filler", FILLER],
    ["a soft hyphen", SOFT_HYPHEN],
    ["a control character", String.fromCodePoint(0x01)],
    ["a private use character", String.fromCodePoint(0xe0_00)],
    ["a lone surrogate", String.fromCharCode(0xd8_00)],
  ])("removes %s before a name is read", (_name, hidden) => {
    expect(text(`@oct${hidden}ocat`)).toBe("`@octocat`");
  });

  test("keeps a family emoji together", () => {
    const family = `👨${ZERO_WIDTH_JOINER}👩${ZERO_WIDTH_JOINER}👧`;
    expect(text(family)).toBe(family);
  });

  test("keeps a non-joiner and an emoji style selector", () => {
    const sample = `می${ZERO_WIDTH_NON_JOINER}خواهم ❤${EMOJI_STYLE}`;
    expect(text(sample)).toBe(sample);
  });

  test("removes an invisible character that splits a comment start, then shows the comment as text", () => {
    expect(text(`a<!${ZERO_WIDTH}-- x -->b`)).toBe("a&lt;!-- x -->b");
  });

  test("replaces the home folder before it wraps a mention", () => {
    expect(text("see /Users/alice/work/@a/b.ts")).toBe("see `~/work/@a/b.ts`");
  });

  test("wraps a mention", () => {
    expect(text("cc @octocat")).toBe("cc `@octocat`");
  });

  test("trims the text", () => {
    expect(text("\n\n a \n\n")).toBe(" a");
  });

  test("gives an empty text for a blank text", () => {
    expect(text(" \n ")).toBe("");
  });

  test("reads a title as one line", () => {
    expect(preparePostText("a\nb", names, "inline").text).toBe("a b");
  });
});

describe("createPostTextPreparer", () => {
  test("prepares a text", () => {
    expect(createPostTextPreparer().prepare("cc @octocat", names).text).toBe(
      "cc `@octocat`",
    );
  });
});
