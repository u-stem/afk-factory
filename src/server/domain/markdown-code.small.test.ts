import { describe, expect, test } from "bun:test";

import {
  expectForAll,
  trickyText,
} from "@tools/test-support/property.test-support";
import { array, constantFrom } from "fast-check";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

import {
  closeCodeFence,
  codeSpan,
  foldedCodeBlock,
  safeSpan,
} from "@/server/domain/markdown-code";

describe("codeSpan", () => {
  test.each([
    ["plain text", "bun test", "`bun test`"],
    ["inner backticks", "a `b` c", "``a `b` c``"],
    ["a longer inner run", "a ``b`` c", "```a ``b`` c```"],
    ["a leading backtick", "`a", "`` `a ``"],
    ["a trailing backtick", "a`", "`` a` ``"],
    ["line breaks", "a\r\nb\n\nc", "`a b c`"],
  ])("wraps %s in one code span", (_case, text, expected) => {
    expect(codeSpan(text)).toBe(expected);
  });
});

// 描いたコードの範囲の中身を、元の文と比べられる形にする。空白の数は、描くときに変わるので、比べない。
function plainText(html: string): string {
  return html
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}
const spaced = (text: string) =>
  text.replaceAll("\0", "\uFFFD").replaceAll(/\s+/g, " ").trim();

describe("codeSpan rendered like GitHub", () => {
  test("draws any text as one range of code, and loses nothing", async () => {
    await expectForAll(
      trickyText.filter((text) => text !== ""),
      (text) => {
        const html = micromark(`x ${codeSpan(text)} y`);
        const code = /^<p>x <code>([^<]*)<\/code> y<\/p>$/.exec(html)?.[1];
        return code !== undefined && spaced(plainText(code)) === spaced(text);
      },
    );
  });
});

describe("foldedCodeBlock rendered like GitHub", () => {
  test("keeps any text inside of the block", async () => {
    await expectForAll(trickyText, (text) =>
      /^<pre><code>[^<]*<\/code><\/pre>\n<p>after<\/p>$/.test(
        micromark(`${foldedCodeBlock(text)}\n\nafter`),
      ),
    );
  });
});

describe("safeSpan", () => {
  test("keeps the text in one span when an image address stands before a backtick", () => {
    expect(
      safeSpan(
        "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd`x Fixes #12",
        "hidden",
      ),
    ).toBe("`` `x Fixes #12 ``");
  });

  test("writes the fixed text when only an image address was there", () => {
    expect(
      safeSpan(
        "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd",
        "hidden",
      ),
    ).toBe("hidden");
  });

  test("removes an image address before it cuts the text", () => {
    expect(
      safeSpan(
        "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd text",
        "hidden",
        10,
      ),
    ).toBe("`text`");
  });

  test("wraps a plain text in one code span", () => {
    expect(safeSpan("src/a.ts", "hidden")).toBe("`src/a.ts`");
  });

  test.each([
    ["a closing tag", "a</details>b"],
    ["an opening tag", "a<details>b"],
    ["a less-than sign", "a<b"],
    ["a greater-than sign", "a>b"],
  ])("writes the fixed text for a text that holds %s", (_case, text) => {
    expect(safeSpan(text, "hidden")).toBe("hidden");
  });

  test("cuts a text that is longer than the limit", () => {
    expect(safeSpan("abcdef", "hidden", 3)).toBe("`abc…`");
  });

  test("does not cut a text inside a surrogate pair", () => {
    expect(safeSpan("a😀b", "hidden", 2)).toBe("`a😀…`");
  });

  test("keeps a text that is as long as the limit", () => {
    expect(safeSpan("abc", "hidden", 3)).toBe("`abc`");
  });

  test("does not cut a text when there is no limit", () => {
    expect(safeSpan("a".repeat(500), "hidden")).toBe(`\`${"a".repeat(500)}\``);
  });
});

describe("closeCodeFence", () => {
  test.each([
    ["a closed fence", "a\n```\ncode\n```\nb"],
    ["no fence", "plain text"],
    ["an inline run of three backticks", "use ```x``` here"],
    ["an inline code span at the start of a line", "```x``` here"],
    ["a longer fence that holds a shorter one", "````\n```\n````"],
    ["a closing fence that is longer", "```\ncode\n`````"],
  ])("keeps %s as it is", (_case, text) => {
    expect(closeCodeFence(text)).toBe(text);
  });

  test.each([
    ["backticks", "a\n```ts\ncode", "a\n```ts\ncode\n```"],
    ["tildes", "~~~\ncode", "~~~\ncode\n~~~"],
    ["a long fence", "````\n```\ncode", "````\n```\ncode\n````"],
    ["a fence of another kind inside", "```\n~~~\ncode", "```\n~~~\ncode\n```"],
    ["an indented fence", "  ```\n  code", "  ```\n  code\n  ```"],
    [
      "a fence in a list item, with the indent of the item",
      "- item\n  ```sh\n  cmd",
      "- item\n  ```sh\n  cmd\n  ```",
    ],
    [
      "a fence in an ordered list item",
      "1. item\n   ```sh\n   cmd",
      "1. item\n   ```sh\n   cmd\n   ```",
    ],
  ])("closes %s that is left open", (_case, text, expected) => {
    expect(closeCodeFence(text)).toBe(expected);
  });

  test.each([
    ["a fence in a block quote", "> ```sh\n> cmd"],
    ["a fence in a nested list item", "- a\n  - b\n    ```sh\n    cmd"],
    [
      "a fence that the end of a list item already closed",
      "- item\n  ```sh\n  cmd\n\nparagraph",
    ],
  ])(
    "leaves %s as it is, because it cannot be closed in the same place",
    (_case, text) => {
      expect(closeCodeFence(text)).toBe(text);
    },
  );

  test("does not close the fence with a line that has text after the marker", () => {
    expect(closeCodeFence("```\ncode\n``` text")).toBe(
      "```\ncode\n``` text\n```",
    );
  });

  test("does not read a line that is indented by four spaces as a fence", () => {
    expect(closeCodeFence("    ```\ncode")).toBe("    ```\ncode");
  });

  test("starts the closing fence on a new line when the text ends with a line break", () => {
    expect(closeCodeFence("```\ncode\n")).toBe("```\ncode\n```");
  });
});

describe("closeCodeFence rendered like GitHub", () => {
  const RECORD = "<details>\n\n<summary>record</summary>\n\nbody\n\n</details>";
  const render = (body: string) =>
    micromark(`${closeCodeFence(body)}\n\n${RECORD}`, {
      extensions: [gfm()],
      htmlExtensions: [gfmHtml()],
      allowDangerousHtml: true,
    });

  // 記録の折りたたみが、コードの中に描かれると、タグが文字として出る。
  test.each([
    ["a fence at the top level", "```sh\ncmd"],
    ["an indented fence at the top level", "   ```sh\n   cmd"],
    ["a tilde fence", "~~~sh\ncmd"],
    ["a fence in a list item", "- item\n  ```sh\n  cmd"],
    ["a fence in an ordered list item", "1. item\n   ```sh\n   cmd"],
    ["a fence in a nested list item", "- a\n  - b\n    ```sh\n    cmd"],
    ["a fence in a block quote", "> ```sh\n> cmd"],
    [
      "a fence that the end of a list item already closed",
      "- item\n  ```sh\n  cmd\n\nparagraph",
    ],
  ])("draws the record outside of the code after %s", (_case, body) => {
    expect(render(body)).not.toContain("&lt;details&gt;");
  });

  test("draws the record as a folding block after a fence in a list item", () => {
    expect(render("- item\n  ```sh\n  cmd")).toContain(
      "<details>\n<summary>record</summary>",
    );
  });

  // 字下げのあるフェンスは入れない。後に浅い行が来ると、閉じずに返す決まりのためである。
  const LINES = [
    "```",
    "````",
    "```ts",
    "``` a`b",
    "```\t",
    "~~~",
    "~~~~",
    "~~~ a",
    "~~~`",
    "`x`",
    "a ```",
    "  text",
    "text",
    "",
  ] as const;

  test("draws what follows outside of the code, for any mix of fences", async () => {
    await expectForAll(
      array(constantFrom(...LINES), { maxLength: 9 }),
      (lines) =>
        micromark(`${closeCodeFence(lines.join("\n"))}\n\nafter`).endsWith(
          "<p>after</p>",
        ),
    );
  });
});
