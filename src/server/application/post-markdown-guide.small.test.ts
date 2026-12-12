import { describe, expect, test } from "bun:test";

import {
  postMarkdownGuide,
  SUGGESTION_GUIDE,
} from "@/server/application/post-markdown-guide";

describe("postMarkdownGuide", () => {
  test("says that the text is posted to GitHub as Markdown", () => {
    expect(postMarkdownGuide("答えの文")[0]).toBe(
      "- 答えの文は、GitHub に、Markdown のまま書かれます。GitHub の画面で、人が読みます。",
    );
  });

  test("tells how to write code and names", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "言語名を付けたコードの囲み",
    );
  });

  test("tells that a mention is wrapped, not sent", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "`@名前` は、書かないでください。書いても、ファクトリーがコードの範囲に包むので、通知は送られません。",
    );
  });

  test("tells not to break a line inside a paragraph", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "段落の途中で、改行しないでください。",
    );
  });

  test("tells not to write a tag of HTML", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "HTML のタグは、書かないでください。Markdown で書いてください。",
    );
  });

  test("tells that a tag and a comment of HTML are shown as text", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "`<details>` や `<img>` や HTML のコメント(`<!-- -->`)は、タグにならず、そのまま文字で見えます。",
    );
  });

  test("tells that an image becomes a link", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "画像(`![](...)`)は、リンクになります。",
    );
  });

  test("tells to write a path from the root of the repository", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "ファイルは、リポジトリ直下からのパス(`src/a.ts` など)で書いてください。",
    );
  });

  test("tells that a path of this Mac is replaced, also in code", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "この Mac のフォルダのパスは、`~` などの短い名前に書き換えられます。コードの囲みの中も同じです。",
    );
  });

  test("does not tell about a suggestion block", () => {
    expect(postMarkdownGuide("x").join("\n")).not.toContain("suggestion");
  });
});

describe("SUGGESTION_GUIDE", () => {
  test("tells to write a suggestion block for a replacement of the line", () => {
    expect(SUGGESTION_GUIDE.join("\n")).toContain("`suggestion` の囲み");
  });

  test("restricts the block to a finding that has a path and a line", () => {
    expect(SUGGESTION_GUIDE.join("\n")).toContain(
      "`path` と `line` がある指摘だけです。",
    );
  });
});
