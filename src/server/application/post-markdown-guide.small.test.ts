import { describe, expect, test } from "bun:test";

import {
  postMarkdownGuide,
  SUGGESTION_GUIDE,
} from "@/server/application/post-markdown-guide";

describe("postMarkdownGuide", () => {
  test("says that the text is posted to GitHub as Markdown", () => {
    expect(postMarkdownGuide("答えの文")[0]).toBe(
      "- 答えの文は、GitHub に、Markdown のまま書かれます。",
    );
  });

  test("tells how to write code and names", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "言語名を付けたコードの囲み",
    );
  });

  test("tells not to write a mention", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "`@名前` は、書かないでください。",
    );
  });

  test("tells not to break a line inside a paragraph", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "1つの段落は、1行に書いてください。",
    );
  });

  test("tells not to write a tag or a comment of HTML, which are shown as text", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "HTML のタグとコメントは、書かないでください。そのまま文字で見えます。",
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
