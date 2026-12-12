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

  test("tells that a comment of HTML is removed and a path of this Mac is replaced", () => {
    expect(postMarkdownGuide("x").join("\n")).toContain(
      "HTML のコメント(`<!-- -->`)は、取り除かれます。この Mac のパスは、`~` などの短い名前に書き換えられます。",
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
