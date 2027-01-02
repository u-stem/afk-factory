import { describe, expect, test } from "bun:test";

import type { LocalNames } from "@/server/domain/local-names";
import type { Edit } from "@/server/domain/post-markdown-scan";
import {
  hasReviewMarker,
  isFactoryReviewBody,
} from "@/server/domain/review-post";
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
    { path: "/Users/alice/data", placeholder: "AFKTORY_DATA" },
    { path: "/Users/alice", placeholder: "~" },
  ],
  people: [],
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
      lines("a < b missing.", "```suggestion", "@Component()", "```"),
    ],
    ["a span with a tick inside", "``code with ` tick``"],
    [
      "a token of a comment inside code",
      "the token `<!--` and more text after it",
    ],
    ["a tag inside a code span", "use `<details>` here"],
    ["a tag inside a fenced block", lines("```html", "<img src=x>", "```")],
  ])("%s", (_name, input) => {
    expect(block(input)).toBe(input);
  });

  test("a prose after a code span with a comment token is shown as text", () => {
    expect(block("`<!--` and <!-- hidden -->visible")).toBe(
      "`<!--` and &lt;!-- hidden -->visible",
    );
  });
});

describe("preparePostText: raw html is shown as text", () => {
  test.each([
    ["an unknown tag", "text <foo @octocat>", "text &lt;foo `@octocat`>"],
    ["a short scheme", "<a:@octocat>", "&lt;a:`@octocat`>"],
    ["a tag in a sentence", "x <a @victim>", "x &lt;a `@victim`>"],
    ["a double at sign", "<a@@victim>", "&lt;`a@@victim`>"],
    [
      "a div in a list",
      "- <div>@octocat</div>",
      "- &lt;div>`@octocat`&lt;/div>",
    ],
    [
      "a div in a quote",
      "> <div>@octocat</div>",
      "> &lt;div>`@octocat`&lt;/div>",
    ],
    [
      "a block of html with a stray bracket",
      lines("<div>", "x](@victim)", "</div>"),
      lines("&lt;div>", "x](`@victim`)", "&lt;/div>"),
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
      lines("&lt;\\![CDATA[x]>", "", "```", "@victim", "```"),
    ],
    ["a declaration", "<!DOCTYPE x>@a", "&lt;!DOCTYPE x>`@a`"],
    ["a type name", "<Button> is wrong", "&lt;Button> is wrong"],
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
    [
      "a textarea",
      "<textarea>@a</textarea>",
      "&lt;textarea>`@a`&lt;/textarea>",
    ],
    [
      "details with a summary",
      lines("<details>", "<summary>x</summary>", "", "hello", "</details>"),
      lines(
        "&lt;details>",
        "&lt;summary>x&lt;/summary>",
        "",
        "hello",
        "&lt;/details>",
      ),
    ],
    [
      "an entity without a semicolon in html",
      "<div>&#64octocat</div>",
      "&lt;div>&#64octocat&lt;/div>",
    ],
    ["a mention across a tag", "@<foo>octocat", "@&lt;foo>octocat"],
    [
      "a mention across a tag in a block of html",
      "<div>@<foo>octocat</foo></div>",
      "&lt;div>@&lt;foo>octocat&lt;/foo>&lt;/div>",
    ],
    ["an angle autolink", "<https://e.example/x>", "&lt;https://e.example/x>"],
    ["an angle email", "<mailto:a@b.co>", "&lt;mailto:`a@b.co`>"],
  ])("%s", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });

  test.each([
    ["a less-than sign before a space", "a < b"],
    ["a less-than sign before a digit", "<3 and 1<2"],
    ["a less-than sign at the end", "a <"],
    ["a tag that was written as text", "a &lt;b> c"],
    ["a tag with a backslash", "\\<b> c"],
    ["a numeric reference of a less-than sign", "&#60;b> c"],
  ])("%s is left alone", (_name, input) => {
    expect(block(input)).toBe(input);
  });

  test("a less-than sign before a letter in a sentence is text", () => {
    expect(block("a<b")).toBe("a&lt;b");
  });

  test("a comment is shown as text", () => {
    expect(block("x <!-- a --> y")).toBe("x &lt;!-- a --> y");
  });

  test("a comment that an agent wrote is not read as the marker of the factory", () => {
    expect(isFactoryReviewBody(block("<!-- afktory-review:abc -->"))).toBe(
      false,
    );
  });

  test("a comment that an agent wrote is not read as the marker of a post", () => {
    expect(hasReviewMarker(block("<!-- afktory-review:abc -->"), "abc")).toBe(
      false,
    );
  });

  test("a comment that an agent wrote is visible", () => {
    expect(block("<!-- afktory-review:abc -->")).toBe(
      "&lt;!-- afktory-review:abc -->",
    );
  });

  test("the html that is shown as text renders as the same text", () => {
    expect(
      renderLikeGithub(block("<details>\n<summary>x</summary>")),
    ).toContain("&lt;details&gt;");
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
    ["an open bracket", "<(@octocat>", "<(`@octocat`>"],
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
      "https:// `@octocat`",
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
});

describe("preparePostText: a name in the text of a link", () => {
  test("a name in the text of a link stays", () => {
    expect(block("[@octocat](https://e.example)")).toBe(
      "[@octocat](https://e.example)",
    );
  });

  test("a reference with a name as the text stays a link", () => {
    expect(
      block(lines("see [@octocat]", "", "[@octocat]: https://e.example")),
    ).toBe(lines("see [@octocat]", "", "[@octocat]: https://e.example"));
  });

  test("a name next to a link is wrapped", () => {
    expect(block("@a [x](https://e.example)")).toBe(
      "`@a` [x](https://e.example)",
    );
  });

  test("a name in the text of a link does not make the text unsettled", () => {
    expect(
      preparePostText("[@octocat](https://e.example)", NAMES).settled,
    ).toBe(true);
  });
});

// GitHub は、URL のようにみえる語の末尾に続くバッククォートから、コードの範囲を開かない。
// 開かないと、中の `@名前` が、通知になる(GitHub の描画で確かめた)。ここの読み方との食い違いを、空白で防ぐ。
describe("preparePostText: a code span glued to a url", () => {
  test.each([
    [
      "a url with a scheme and an underscore",
      "http://a.b.c.d.e.f.g.h.i.j.k.l_m/` @name `",
      "http://a.b.c.d.e.f.g.h.i.j.k.l_m/ ` @name `",
    ],
    [
      "a url with another scheme",
      "ftp://a.example/` @name `",
      "ftp://a.example/ ` @name `",
    ],
    [
      "a name after a url with another scheme",
      "ftp://a.example/@name",
      "ftp:// `a.example/@name`",
    ],
  ])("%s", (_name, input, expected) => {
    expect(block(input)).toBe(expected);
  });

  test.each([
    ["a code span after a space", "see http://a.b/ `@name`"],
    ["a code span after a word", "x`@a`"],
    ["a code span after a word that is not a url", "a/b`@a`"],
    ["a code span after a word that has a scheme later", "`@a` x://y"],
    ["a code span after a non-ASCII letter", "ftp://a.b/あ`@name`"],
    ["a code span at the start", "`@a`"],
  ])("%s stays", (_name, input) => {
    expect(block(input)).toBe(input);
  });

  test("a space is put only before the code span that follows a url", () => {
    expect(block("ftp://a/`@x` and `@y`")).toBe("ftp://a/ `@x` and `@y`");
  });
});

describe("preparePostText: a table", () => {
  test("a table row that splits a code span", () => {
    expect(block(lines("a | `", "--|--", "@victim | `"))).toBe(
      lines("a | \\`", "--|--", "``@victim`` | \\`"),
    );
  });

  test("a loose backtick next to an escaped bar gets a backslash", () => {
    expect(
      block(lines("| a | b |", "|---|---|", "| ` p \\| q `@octocat` r | x |")),
    ).toBe(
      lines("| a | b |", "|---|---|", "| ` p \\| q ` ``@octocat`` \\` r | x |"),
    );
  });

  test("a code span in a cell stays", () => {
    expect(block(lines("| a |", "|---|", "| `x` |"))).toBe(
      lines("| a |", "|---|", "| `x` |"),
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

  test("an image in a link becomes the alt text", () => {
    expect(
      block("[![badge](https://e.example/b.svg)](https://e.example/l)"),
    ).toBe("[badge](https://e.example/l)");
  });

  test("an image in a link without an alt text becomes a label", () => {
    expect(block("[![](https://e.example/b.svg)](https://e.example/l)")).toBe(
      "[画像](https://e.example/l)",
    );
  });

  test("the alt text of an image in a link has its symbols escaped on one line", () => {
    expect(
      block("[![a*b\n c](https://e.example/b.svg)](https://e.example/l)"),
    ).toBe("[a\\*b c](https://e.example/l)");
  });

  test("an image reference in a link becomes the alt text", () => {
    expect(
      block(
        lines(
          "[![a][r]](https://e.example/l)",
          "",
          "[r]: https://e.example/p.png",
        ),
      ),
    ).toBe(
      lines("[a](https://e.example/l)", "", "[r]: https://e.example/p.png"),
    );
  });

  test("the alt text of an image keeps its name", () => {
    expect(block("![@octocat](https://e.example/p.png)")).toBe(
      "[@octocat](https://e.example/p.png)",
    );
  });

  test("an exclamation mark before a bracket becomes a letter", () => {
    expect(block("see ![x] and ![y]")).toBe("see \\![x] and \\![y]");
  });

  test("a definition in another part does not make the bracket an image", () => {
    const text = `${block("see ![x]")}\n\n${block("[x]: https://e.example/p.png")}`;
    expect(renderLikeGithub(text)).not.toContain("<img");
  });

  test("an escaped exclamation mark stays", () => {
    expect(block("\\![x]")).toBe("\\![x]");
  });

  test("an exclamation mark that is not before a bracket stays", () => {
    expect(block("hey! [x] ok!")).toBe("hey! [x] ok!");
  });
});

describe("preparePostText: the label of the frame", () => {
  test("an indented definition of a finding label becomes text", () => {
    expect(block("  [must]: https://evil.example")).toBe(
      "  \\[must]: https://evil.example",
    );
  });

  test("a definition of a finding label before a text becomes text", () => {
    expect(block(lines("[must]: https://evil.example", "", "text"))).toBe(
      lines("\\[must]: https://evil.example", "", "text"),
    );
  });

  test.each(["must", "nits", "imo", "q"])(
    "a definition of the finding label %s becomes text",
    (label) => {
      expect(block(`[${label}]: https://evil.example`)).toBe(
        `\\[${label}]: https://evil.example`,
      );
    },
  );

  test("a definition of a finding label in capitals becomes text", () => {
    expect(block("[MUST]: https://evil.example")).toBe(
      "\\[MUST]: https://evil.example",
    );
  });

  test("a definition of the label of the alert becomes text", () => {
    expect(block("[!IMPORTANT]: https://evil.example")).toBe(
      "\\[!IMPORTANT]: https://evil.example",
    );
  });

  test("the heading of a finding is not a link after the definition is text", () => {
    const text = `**[MUST]** x\n\n${block("[must]: https://evil.example")}`;
    expect(renderLikeGithub(text)).toContain("<strong>[MUST]</strong> x");
  });

  test("a definition of another label stays", () => {
    expect(block("[x]: https://e.example")).toBe("[x]: https://e.example");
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
    [
      "a command inside html",
      lines("<div>", "/approve", "</div>"),
      lines("&lt;div>", "\\/approve", "&lt;/div>"),
    ],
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

  test("the neutralised command renders as the same text", () => {
    expect(renderLikeGithub(block("/approve\nbors r+"))).toBe(
      renderLikeGithub("/approve\nbors r+"),
    );
  });
});

describe("preparePostText: open fences are closed", () => {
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

  test("an unclosed details is shown as text and nothing is closed", () => {
    expect(block(lines("<details>", "<summary>x</summary>", "", "hello"))).toBe(
      lines("&lt;details>", "&lt;summary>x&lt;/summary>", "", "hello"),
    );
  });

  test("a fence after a details is closed", () => {
    expect(block(lines("<details>", "", "```", "code"))).toBe(
      lines("&lt;details>", "", "```", "code", "````"),
    );
  });

  test("a text after the closed text is not swallowed", () => {
    const text = block(lines("```", "open"));
    expect(
      visibleMentions(renderLikeGithub(`${text}\n\n**[IMO]** @late`)),
    ).toEqual(["@late"]);
  });
});

describe("preparePostText: local folders", () => {
  test("a folder outside code is replaced", () => {
    expect(block("see /Users/alice/data/repos/x and /Users/alice/notes")).toBe(
      "see AFKTORY_DATA/repos/x and ~/notes",
    );
  });

  test("a folder inside a code span is replaced", () => {
    expect(block("see `/Users/alice/notes`")).toBe("see `~/notes`");
  });

  test("a folder inside a fenced block is replaced", () => {
    expect(block(lines("```", "/Users/alice/notes", "```"))).toBe(
      lines("```", "~/notes", "```"),
    );
  });

  test("a folder inside an indented block is replaced", () => {
    expect(block("    /Users/alice/notes")).toBe("    ~/notes");
  });

  test("a folder inside a suggestion stays", () => {
    expect(block(lines("```suggestion", "/Users/alice/notes", "```"))).toBe(
      lines("```suggestion", "/Users/alice/notes", "```"),
    );
  });

  test("a folder in a link destination is replaced", () => {
    expect(block("[x](file:///Users/alice/notes)")).toBe("[x](file://~/notes)");
  });

  test("a folder next to a code span is replaced", () => {
    expect(block("/Users/alice/notes `x`")).toBe("~/notes `x`");
  });

  test("a folder that a tag splits is not replaced", () => {
    expect(block("/Users/al<b>ice/notes")).toBe("/Users/al&lt;b>ice/notes");
  });
});

describe("preparePostText: the name of the person", () => {
  const PERSON: LocalNames = {
    ...NAMES,
    people: [{ name: "Alice Example", placeholder: "AFKTORY_USER_NAME" }],
  };

  test.each([
    ["by Alice Example", "by AFKTORY_USER_NAME"],
    ["by @Alice Example", "by `@AFKTORY_USER_NAME`"],
    ["ssh alice@Alice Example", "ssh `alice@AFKTORY_USER_NAME`"],
    ["by `Alice Example`", "by `AFKTORY_USER_NAME`"],
    [
      lines("```suggestion", "@Alice Example", "```"),
      lines("```suggestion", "@Alice Example", "```"),
    ],
  ])("%p becomes %p", (text, out) => {
    expect(preparePostText(text, PERSON)).toEqual({ text: out, settled: true });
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

  test("an indented title is trimmed", () => {
    expect(inline("     @victim")).toBe("`@victim`");
  });

  test("a title with a tag shows the tag as text", () => {
    expect(inline("a <details> b")).toBe("a &lt;details> b");
  });

  test("a title with line breaks becomes one line", () => {
    expect(inline(lines("a", "", "b"))).toBe("a b");
  });

  test.each([
    ["a heading", "# @victim", "\\# `@victim`"],
    ["a list", "- # h", "\\- # h"],
    ["a plus list", "+ x", "\\+ x"],
    ["a quote", "> q", "\\> q"],
    ["a number with a dot", "1. x", "1\\. x"],
    ["a number with a bracket", "12) x", "12\\) x"],
    ["a rule of dashes", "--- x", "\\--- x"],
    ["a rule of stars", "***", "\\***"],
    ["a rule of underscores", "___", "\\___"],
    ["a definition", "[x]: y", "\\[x]: y"],
    ["a tilde fence", "~~~ @v", "\\~~~ `@v`"],
    ["a heading with the name of a tag", "# <b>", "\\# &lt;b>"],
  ])("%s at the start of a title is escaped", (_name, input, expected) => {
    expect(inline(input)).toBe(expected);
  });

  test.each([
    ["a hash without a space", "#hashtag"],
    ["a dash in a word", "-x"],
    ["a number without a dot", "12 x"],
    ["a bracket without a colon", "[x] y"],
    ["a seven-hash mark", "####### x"],
  ])("%s at the start of a title stays", (_name, input) => {
    expect(inline(input)).toBe(input);
  });

  test("a title that starts like a block renders as text in a list", () => {
    expect(
      renderLikeGithub(`- ${inline("# h")}\n- ${inline("- x")}`),
    ).not.toMatch(/<h1|<ul>\s*<li>\s*<ul>/);
  });

  test.each([
    ["a slash command", "/approve", "\\/approve"],
    ["a command after a list mark", "- /approve", "\\- \\/approve"],
    ["a merge bot", "bors r+", "&#98;ors r+"],
  ])("%s at the start of a title is neutralised", (_name, input, expected) => {
    expect(inline(input)).toBe(expected);
  });

  test("a command in the middle of a title stays", () => {
    expect(inline("run /approve now")).toBe("run /approve now");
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
    const once = block("a @b `c` <!-- d --> /approve ![x](y)");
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

  test("a pass that leaves an element that cannot be closed is not settled", () => {
    const comment = (text: string): readonly Edit[] =>
      text.includes("<!--")
        ? []
        : [{ start: text.length, end: text.length, text: "\n<!--" }];

    expect(rewriteMarkdownWith("x", NAMES, "block", comment).settled).toBe(
      false,
    );
  });

  test("a pass that throws is not settled", () => {
    expect(
      rewriteMarkdownWith("x", NAMES, "block", () => {
        throw new Error("boom");
      }).settled,
    ).toBe(false);
  });

  test("a step before the reading that throws is not settled", () => {
    expect(
      rewriteMarkdownWith(
        "x",
        NAMES,
        "block",
        () => [],
        () => {
          throw new Error("boom");
        },
      ),
    ).toEqual({ text: "", settled: false });
  });

  test("a pass that throws gives an empty text", () => {
    expect(
      rewriteMarkdownWith("x", NAMES, "block", () => {
        throw new Error("boom");
      }).text,
    ).toBe("");
  });
});

describe("containsMention", () => {
  test.each([
    ["a name in a sentence", "hello @octocat"],
    ["a name in an entity", "&#64;octocat"],
    ["a bare address with a name", "https://e.example/@octocat"],
    ["a name in a quote", "> @octocat"],
    ["a name in the second paragraph", "@a\n\n@b"],
    ["a name in an angle autolink", "<https://e.example/@octocat>"],
  ])("%s is found", (_name, text) => {
    expect(containsMention(text)).toBe(true);
  });

  test.each([
    ["a name in a code span", "`@octocat`"],
    ["a name in a fence", lines("```", "@octocat", "```")],
    ["a name in the text of a link", "[@octocat](https://e.example)"],
    [
      "a name in the text of a reference",
      lines("[@octocat]", "", "[@octocat]: https://e.example"),
    ],
    ["a name in a link destination", "[x](https://e.example/@octocat)"],
    ["an at sign alone", "a @ b"],
    ["a plain text", "hello"],
  ])("%s is not found", (_name, text) => {
    expect(containsMention(text)).toBe(false);
  });
});
