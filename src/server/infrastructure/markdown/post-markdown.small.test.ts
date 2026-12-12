import { describe, expect, test } from "bun:test";

import type { LocalNames } from "@/server/domain/local-names";
import type { Edit } from "@/server/domain/post-markdown-scan";
import {
  containsMention,
  rewriteMarkdownWith,
} from "@/server/infrastructure/markdown/post-markdown";
import {
  renderLikeGithub,
  visibleMentions,
} from "@/server/infrastructure/markdown/post-markdown.test-support";
import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

const NAMES: LocalNames = {
  folders: [
    { path: "/Users/alice/data", placeholder: "AFK_FACTORY_DATA" },
    { path: "/Users/alice", placeholder: "~" },
  ],
  userName: "alice",
};

const lines = (...rows: string[]): string => rows.join("\n");

function block(text: string): string {
  return preparePostText(text, NAMES).text;
}

function inline(text: string): string {
  return preparePostText(text, NAMES, "inline").text;
}

describe("preparePostText: a mention in a plain sentence", () => {
  test.each([
    ["a name", "Hello @octocat.", "Hello `@octocat`."],
    [
      "a scoped package",
      "@acme/web and @types/node",
      "`@acme/web` and `@types/node`",
    ],
    ["a package with a version", "use react@18 now", "use `react@18` now"],
    ["an email", "mail a@example.com now", "mail `a@example.com` now"],
    ["an entity", "@&#117;ser and @&#49;23", "`@user` and `@123`"],
    ["a hex entity", "&#x40;victim", "`@victim`"],
    ["a decimal entity", "&#64;victim", "`@victim`"],
    ["a named entity", "&commat;victim", "`@victim`"],
    ["a backslash", "\\@name", "`@name`"],
    ["a backslash before an underscore", "@\\_x", "`@_x`"],
    [
      "an at sign alone",
      "x @ y and a@ and @@@ and @-a",
      "x @ y and a@ and @@@ and @-a",
    ],
  ])("%s", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });

  test("emphasis around a name stays", () => {
    expect(block("_@x_ and ~@x~")).toBe("_`@x`_ and ~`@x`~");
  });

  test("a trailing dot stays outside the code span", () => {
    expect(block("Hello @a.")).toBe("Hello `@a`.");
  });

  test("a list, a quote and a heading are wrapped", () => {
    expect(
      block(lines("# @title", "", "> @quote", "", "-  @a", "   - @b")),
    ).toBe(lines("# `@title`", "", "> `@quote`", "", "-  `@a`", "   - `@b`"));
  });

  test("a table cell is wrapped", () => {
    expect(block(lines("| a | b |", "|---|---|", "| @x | `@y` |"))).toBe(
      lines("| a | b |", "|---|---|", "| ``@x`` | `@y` |"),
    );
  });

  test("a footnote is wrapped", () => {
    expect(block(lines("[^1] @x", "", "[^1]: note @y"))).toBe(
      lines("[^1] `@x`", "", "[^1]: note `@y`"),
    );
  });

  test("a hard break keeps its backslash", () => {
    expect(block(lines("This.\\", "@x"))).toBe(lines("This.\\", "`@x`"));
  });

  test("a loose backtick makes the wrapper longer", () => {
    expect(block("` and @x")).toBe("` and ``@x``");
  });

  test("a code span next to a name gets a space", () => {
    expect(block("`a`@x")).toBe("`a` ``@x``");
  });

  test("a name before a code span gets a space", () => {
    expect(block("@x`a`")).toBe("``@x`` `a`");
  });
});

describe("preparePostText: code stays byte for byte", () => {
  test.each([
    ["an inline code span", "see `@Input` here"],
    ["a fenced block", lines("```ts", "@Component()", "```")],
    [
      "a tilde fence around a backtick fence",
      lines("~~~~", "```", "@a", "```", "~~~~"),
    ],
    ["an indented block", lines("    /approve", "    @victim")],
    [
      "a suggestion with a comment",
      lines("```suggestion", "<!-- keep -->", "<div/>", "```"),
    ],
    [
      "a suggestion after prose",
      lines("<Foo> missing.", "```suggestion", "@Component()", "```"),
    ],
    ["a span with a tick inside", "``code with ` tick``"],
    [
      "a token of a comment inside code",
      "the token `<!--` and more text after it",
    ],
  ])("%s", (_name, input) => {
    expect(block(input)).toBe(input);
  });

  test("a prose after a code span with a comment token keeps its text", () => {
    expect(block("`<!--` and <!-- hidden -->visible")).toBe(
      "`<!--` and visible",
    );
  });
});

describe("preparePostText: the payloads of the audit", () => {
  test.each([
    [
      "a destination with a space",
      "[x](@octocat を見て)",
      "[x](`@octocat` を見て)",
    ],
    ["a stray bracket", "foo](@octocat)", "foo](`@octocat`)"],
    ["a destination with two words", "[a](b c @victim)", "[a](b c `@victim`)"],
    [
      "a definition with a stray word",
      "[x]: @octocat hello",
      "[x]: `@octocat` hello",
    ],
    [
      "a definition after text",
      lines("text", "[x]: @victim"),
      lines("text", "[x]: `@victim`"),
    ],
    ["an unknown tag", "text <foo @octocat>", "text <foo `@octocat`>"],
    ["a short scheme", "<a:@octocat>", "<a:`@octocat`>"],
    ["an open bracket", "<(@octocat>", "<(`@octocat`>"],
    ["a tag in a sentence", "x <a @victim>", "x <a `@victim`>"],
    ["a double at sign", "<a@@victim>", "<`a@@victim`>"],
    [
      "a bare address after a word",
      "詳細はwww.example.com/@octocat",
      "詳細は`www.example.com/@octocat`",
    ],
    [
      "a bare address in quotes",
      '"www.x.com/@octocat"',
      '"`www.x.com/@octocat`"',
    ],
    [
      "a bare address with a scheme",
      "https://example.com/@octocat",
      "`https://example.com/@octocat`",
    ],
    [
      "a scheme with a name as the host",
      "https://@octocat",
      "https://`@octocat`",
    ],
    [
      "a div in a list",
      "- <div>@octocat</div>",
      "- <div><code>@octocat</code></div>",
    ],
    [
      "a div in a quote",
      "> <div>@octocat</div>",
      "> <div><code>@octocat</code></div>",
    ],
    [
      "an entity without a semicolon in html",
      "<div>&#64octocat</div>",
      "<div><code>@octocat</code></div>",
    ],
    [
      "a block of html with a stray bracket",
      lines("<div>", "x](@victim)", "</div>"),
      lines("<div>", "x](<code>@victim</code>)", "</div>"),
    ],
    [
      "a style block",
      lines("<style>", "", "@octocat", "</style>"),
      lines("&lt;style>", "", "`@octocat`", "&lt;/style>"),
    ],
    [
      "a processing instruction",
      lines("<?x>", "", "@victim"),
      lines("&lt;?x>", "", "`@victim`"),
    ],
    [
      "a CDATA section before a fence",
      lines("<![CDATA[x]>", "", "```", "@victim", "```"),
      lines("&lt;![CDATA[x]>", "", "```", "@victim", "```"),
    ],
    [
      "a fence inside a list that ends early",
      lines("- a", "  ```", "text", "@victim"),
      lines("- a", "  ```", "text", "`@victim`"),
    ],
    [
      "a heading that splits a code span",
      lines("# `", "@victim `"),
      lines("# `", "``@victim`` `"),
    ],
    [
      "a list item that splits a code span",
      lines("- `", "- @victim `"),
      lines("- `", "- ``@victim`` `"),
    ],
    [
      "a type name followed by an inline code",
      "<Button> is wrong, use `@Input`",
      "<Button> is wrong, use `@Input`",
    ],
    [
      "a reference link with a name as the label",
      "[foo][@bar]",
      "[foo][`@bar`]",
    ],
    ["an indented block", "    @Component", "    @Component"],
  ])("%s", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });

  test("a setext heading with a name", () => {
    expect(block(lines("Setext @title", "==="))).toBe(
      lines("Setext `@title`", "==="),
    );
  });

  test("a table row that splits a code span", () => {
    expect(block(lines("a | `", "--|--", "@victim | `"))).toBe(
      lines("a | `", "--|--", "``@victim`` | `"),
    );
  });

  test("a mention across a tag that GitHub may remove", () => {
    expect(block("@<foo>octocat")).toBe("@&lt;foo>octocat");
  });

  test("a mention across a tag in a block of html", () => {
    expect(block("<div>@<foo>octocat</foo></div>")).toBe(
      "<div>@&lt;foo>octocat</foo></div>",
    );
  });
});

describe("preparePostText: images", () => {
  test("an image becomes a link", () => {
    expect(block("![alt](https://e.example/p.png)")).toBe(
      "[alt](https://e.example/p.png)",
    );
  });

  test("an image without an alt text gets a label", () => {
    expect(block("![](https://evil.example/p?d=x)")).toBe(
      "[画像](https://evil.example/p?d=x)",
    );
  });

  test("an image reference becomes a link reference", () => {
    expect(block(lines("![a][r]", "", "[r]: https://e.example/p.png"))).toBe(
      lines("[a][r]", "", "[r]: https://e.example/p.png"),
    );
  });

  test("an image reference without an alt text gets a label", () => {
    expect(block(lines("![][r]", "", "[r]: https://e.example/p.png"))).toBe(
      lines("[画像][r]", "", "[r]: https://e.example/p.png"),
    );
  });

  test("an image in a link becomes a link in a link", () => {
    expect(
      block("[![badge](https://e.example/b.svg)](https://e.example/l)"),
    ).toBe("[[badge](https://e.example/b.svg)](https://e.example/l)");
  });

  test("the alt text of an image is wrapped", () => {
    expect(block("![@octocat](https://e.example/p.png)")).toBe(
      "[`@octocat`](https://e.example/p.png)",
    );
  });

  test.each([
    [
      "an img tag",
      '<img src="https://e.example/x.png">',
      '&lt;img src="https://e.example/x.png">',
    ],
    [
      "a picture with a source",
      '<picture><source srcset="https://e.example/y"></picture>',
      '&lt;picture>&lt;source srcset="https://e.example/y">&lt;/picture>',
    ],
    [
      "a video",
      '<video src="https://e.example/v.mp4"></video>',
      '&lt;video src="https://e.example/v.mp4">&lt;/video>',
    ],
    [
      "a script",
      "see <script>@octocat</script>",
      "see &lt;script>`@octocat`&lt;/script>",
    ],
    ["a style", "<style>x</style>", "&lt;style>x&lt;/style>"],
    [
      "a textarea",
      "<textarea>@a</textarea>",
      "&lt;textarea>`@a`&lt;/textarea>",
    ],
  ])("%s becomes text", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });
});

describe("preparePostText: html comments", () => {
  test.each([
    ["a comment in a sentence", "<!-- a --> text <!--b-->x", " text x"],
    ["an empty comment", "x<!---->y", "xy"],
    ["a short comment", "x<!-->y", "xy"],
    ["a comment that is made by the removal", "<!<!-- -->-- x -->", ""],
    ["an unclosed comment", "keep\n<!-- never closed", "keep"],
    [
      "a marker forged in a comment",
      "x\n<!-- afk-factory-review:abc -->\ny",
      "x\n\ny",
    ],
  ])("%s", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });

  test("a forged marker is not left in the text", () => {
    expect(block("<!-- afk-factory-review:abc -->")).not.toContain(
      "afk-factory-review",
    );
  });

  test("a stray less-than sign in a block of html becomes text", () => {
    expect(block(lines("<div>", "<foo", "@victim"))).toBe(
      lines("<div>", "&lt;foo", "<code>@victim</code>", "</div>"),
    );
  });

  test("a declaration becomes text", () => {
    expect(block("<!DOCTYPE x>@a")).toBe("&lt;!DOCTYPE x>`@a`");
  });
});

describe("preparePostText: line starts that read as commands", () => {
  test.each([
    ["a slash command", "/approve", "\\/approve"],
    ["a command with an argument", "/deploy prod", "\\/deploy prod"],
    ["a command with a dash", "/ok-to-test", "\\/ok-to-test"],
    ["a merge bot", "bors r+", "&#98;ors r+"],
    ["a merge bot in capitals", "BORS try", "&#66;ORS try"],
    ["a test request", "ok to test", "&#111;k to test"],
    ["a command in a list", "- /lgtm", "- \\/lgtm"],
    ["a command in a task", "- [ ] /approve", "- [ ] \\/approve"],
    ["a command in a numbered list", "1) bors try", "1) &#98;ors try"],
    ["a command in a quote", "> /retest now", "> \\/retest now"],
    [
      "a command after text",
      lines("text", "/approve"),
      lines("text", "\\/approve"),
    ],
    ["a command after indentation", "  /lgtm", "  \\/lgtm"],
  ])("%s", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });

  test.each([
    ["a path", "/api/announcement を確認"],
    ["a home path", "/Users/bob/x"],
    ["a slash in the middle", "do /approve now"],
    ["a command inside a fence", lines("```", "/approve", "```")],
    ["a command inside an indented block", "    /approve"],
    ["a command inside a code span", "`/approve`"],
    ["a command inside a multi-line code span", lines("`a", "/approve`")],
    ["a double slash", "//approve"],
    ["a name that continues", "/approve-now!"],
    ["a word that continues", "bors-ng"],
  ])("%s is left alone", (_name, input) => {
    expect(block(input)).toBe(input);
  });

  test("a command inside html becomes a numeric reference", () => {
    expect(block(lines("<div>", "/approve", "</div>"))).toBe(
      lines("<div>", "&#47;approve", "</div>"),
    );
  });

  test("the neutralised command renders as the same text", () => {
    expect(renderLikeGithub(block("/approve\nbors r+"))).toBe(
      renderLikeGithub("/approve\nbors r+"),
    );
  });
});

describe("preparePostText: open blocks are closed", () => {
  test("an unclosed fence is closed", () => {
    expect(block(lines("Summary.", "```", "open @victim"))).toBe(
      lines("Summary.", "```", "open @victim", "````"),
    );
  });

  test("an unclosed tilde fence is closed", () => {
    expect(block(lines("~~~", "@victim"))).toBe(
      lines("~~~", "@victim", "~~~~"),
    );
  });

  test("an unclosed suggestion is closed", () => {
    expect(block(lines("```suggestion", "const a = 1;"))).toBe(
      lines("```suggestion", "const a = 1;", "````"),
    );
  });

  test("an unclosed details is closed", () => {
    expect(block(lines("<details>", "<summary>x</summary>", "", "hello"))).toBe(
      lines("<details>", "<summary>x</summary>", "", "hello", "</details>"),
    );
  });

  test("an unclosed pre is closed", () => {
    expect(block(lines("<pre>", "@victim"))).toBe(
      lines("<pre>", "<code>@victim</code>", "</pre>"),
    );
  });

  test("a fence and a details are both closed", () => {
    expect(block(lines("<details>", "", "```", "code"))).toBe(
      lines("<details>", "", "```", "code", "````", "</details>"),
    );
  });

  test("an unknown tag is not closed", () => {
    expect(block("<Foo> missing.")).toBe("<Foo> missing.");
  });

  test("a closing tag without an opening tag does nothing", () => {
    expect(block("</div> text")).toBe("</div> text");
  });

  test("a self-closing tag is not closed", () => {
    expect(block("<div/> text")).toBe("<div/> text");
  });

  test("a closed element is not closed again", () => {
    expect(block("<b>x</b>")).toBe("<b>x</b>");
  });

  test("a text after the closed text is not swallowed", () => {
    const text = block(lines("```", "open"));
    expect(
      visibleMentions(renderLikeGithub(`${text}\n\n**重要** @late`)),
    ).toEqual(["@late"]);
  });
});

describe("preparePostText: local folders", () => {
  test("a folder outside code is replaced", () => {
    expect(block("see /Users/alice/data/repos/x and /Users/alice/notes")).toBe(
      "see AFK_FACTORY_DATA/repos/x and ~/notes",
    );
  });

  test("a folder inside a code span stays", () => {
    expect(block("see `/Users/alice/notes`")).toBe("see `/Users/alice/notes`");
  });

  test("a folder inside a fenced block stays", () => {
    expect(block(lines("```", "/Users/alice/notes", "```"))).toBe(
      lines("```", "/Users/alice/notes", "```"),
    );
  });

  test("a folder in a link destination is replaced", () => {
    expect(block("[x](file:///Users/alice/notes)")).toBe("[x](file://~/notes)");
  });

  test("a folder next to a code span is replaced", () => {
    expect(block("/Users/alice/notes `x`")).toBe("~/notes `x`");
  });

  test("a folder that a comment splits is replaced after the comment goes", () => {
    expect(block("/Users/al<!-- -->ice/notes")).toBe("~/notes");
  });
});

describe("preparePostText: one line", () => {
  test("a title that has a fence in it keeps its name wrapped", () => {
    expect(inline(lines("x", "```", "@victim"))).toBe("x \\`\\`\\` `@victim`");
  });

  test("a loose backtick in a title gets a backslash, so that it does not pair with the next line", () => {
    expect(inline("Use `foo")).toBe("Use \\`foo");
  });

  test("a code span in a title stays", () => {
    expect(inline("Use `foo` here")).toBe("Use `foo` here");
  });

  test("an escaped backtick in a title stays", () => {
    expect(inline("Use \\`foo")).toBe("Use \\`foo");
  });

  test("a loose backtick in a block is left alone", () => {
    expect(block("Use `foo")).toBe("Use `foo");
  });

  test("a title is not read as a block", () => {
    expect(inline("# @victim")).toBe("# `@victim`");
  });

  test("a title that starts with a tilde fence keeps its name wrapped", () => {
    expect(inline("~~~ @victim")).toBe("~~~ `@victim`");
  });

  test("an indented title is trimmed", () => {
    expect(inline("     @victim")).toBe("`@victim`");
  });

  test("a title with an unclosed element is closed on the same line", () => {
    expect(inline("a <details> b")).toBe("a <details> b</details>");
  });

  test("a title with a command is left alone", () => {
    expect(inline("/approve")).toBe("/approve");
  });

  test("a title with line breaks becomes one line", () => {
    expect(inline(lines("a", "", "b"))).toBe("a b");
  });
});

describe("preparePostText: whether the rewriting settled", () => {
  test("a plain text settles", () => {
    expect(preparePostText("hello @a", NAMES).settled).toBe(true);
  });

  test("the text is empty for an empty input", () => {
    expect(preparePostText("", NAMES).text).toBe("");
  });

  test("the text of a prepared text is stable", () => {
    const once = block("a @b `c` <!-- d --> /approve");
    expect(block(once)).toBe(once);
  });

  test("a text with many names settles", () => {
    expect(preparePostText("@a ".repeat(2000), NAMES).settled).toBe(true);
  });
});

describe("rewriteMarkdownWith", () => {
  const toggle = (text: string): readonly Edit[] => [
    { start: 0, end: text.length, text: text === "a" ? "b" : "a" },
  ];
  const double = (text: string): readonly Edit[] => [
    { start: text.length, end: text.length, text },
  ];
  // 開く印を、毎回足す。閉じる印を足しても、落ち着かない。
  const open = (text: string): readonly Edit[] => [
    { start: text.length, end: text.length, text: "<details>" },
  ];

  test("a pass that does not settle is not settled", () => {
    expect(rewriteMarkdownWith("a", NAMES, "block", toggle).settled).toBe(
      false,
    );
  });

  test("a pass that grows without end is stopped", () => {
    expect(
      rewriteMarkdownWith("0123456789abcdefghij", NAMES, "block", double).text
        .length,
    ).toBeLessThan(20 * 8 * 2 + 4096 * 2);
  });

  test("a pass that grows without end is not settled", () => {
    expect(
      rewriteMarkdownWith("0123456789abcdefghij", NAMES, "block", double)
        .settled,
    ).toBe(false);
  });

  test("a pass that opens an element each time is not settled", () => {
    expect(rewriteMarkdownWith("x", NAMES, "block", open).settled).toBe(false);
  });

  test("a pass that does nothing settles", () => {
    expect(rewriteMarkdownWith("x", NAMES, "block", () => []).settled).toBe(
      true,
    );
  });

  test("a pass that removes the lead is not settled", () => {
    expect(
      rewriteMarkdownWith("x", NAMES, "inline", () => [
        { start: 0, end: 2, text: "" },
      ]).settled,
    ).toBe(false);
  });
});

describe("containsMention", () => {
  test.each([
    ["a name in a sentence", "hello @octocat"],
    ["a name in a link label", "[@octocat](https://e.example)"],
    ["a name in html text", "<div>@octocat</div>"],
    ["a name in an entity", "&#64;octocat"],
    ["a bare address with a name", "https://e.example/@octocat"],
    ["a name across a tag that may go", "@<foo>octocat"],
    ["a name across a tag in html", "<div>@<foo>octocat</foo></div>"],
  ])("%s is found", (_name, text) => {
    expect(containsMention(text)).toBe(true);
  });

  test.each([
    ["a name in a code span", "`@octocat`"],
    ["a name in a fence", lines("```", "@octocat", "```")],
    ["a name in an html code", "<div><code>@octocat</code></div>"],
    ["a name in a link destination", "[x](https://e.example/@octocat)"],
    ["a name in an angle autolink", "<https://e.example/@octocat>"],
    ["an at sign alone", "a @ b"],
    ["a plain text", "hello"],
  ])("%s is not found", (_name, text) => {
    expect(containsMention(text)).toBe(false);
  });

  test("a line that is ignored is not read", () => {
    expect(
      containsMention(lines("@octocat さん", "hello"), ["@octocat さん"]),
    ).toBe(false);
  });

  test("a line that is not ignored is read", () => {
    expect(
      containsMention(lines("@octocat さん", "@other"), ["@octocat さん"]),
    ).toBe(true);
  });
});
