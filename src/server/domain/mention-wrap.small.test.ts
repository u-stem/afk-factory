import { describe, expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { wrapMentions } from "@/server/domain/mention-wrap";

describe("wrapMentions on text that mentions someone", () => {
  test.each([
    ["a user", "cc @octocat please", "cc `@octocat` please"],
    ["a user at the start", "@octocat さんへ", "`@octocat` さんへ"],
    ["a user before a full stop", "thanks @octocat.", "thanks `@octocat`."],
    ["a user in parentheses", "(@octocat)", "(`@octocat`)"],
    ["a user in bold", "**@octocat**", "**`@octocat`**"],
    ["a team", "ask @github/docs-team", "ask `@github/docs-team`"],
    ["a scoped package", "add @types/node", "add `@types/node`"],
    [
      "another scoped package",
      "bun --filter @sugara/web",
      "bun --filter `@sugara/web`",
    ],
    ["a package with a version", "use react@18", "use `react@18`"],
    ["an e-mail address", "write to a@example.com", "write to `a@example.com`"],
    ["two users", "@a and @b", "`@a` and `@b`"],
    ["a user in a heading", "## Ask @octocat", "## Ask `@octocat`"],
    ["a user in a list item", "- @octocat", "- `@octocat`"],
    ["a user in a table cell", "| @octocat |", "| `@octocat` |"],
    [
      "a user in link text",
      "[@octocat](https://e.com)",
      "[`@octocat`](https://e.com)",
    ],
  ])("wraps %s", (_name, input, expected) => {
    expect(wrapMentions(input)).toBe(expected);
  });
});

describe("wrapMentions on the ways to write an at sign", () => {
  test.each([
    ["a decimal reference", "&#64;octocat", "`@octocat`"],
    ["a decimal reference with zeros", "&#0064;octocat", "`@octocat`"],
    ["a hexadecimal reference", "&#x40;octocat", "`@octocat`"],
    ["a hexadecimal reference in capitals", "&#X0040;octocat", "`@octocat`"],
    ["a named reference", "&commat;octocat", "`@octocat`"],
    ["a backslash", "\\@octocat", "`@octocat`"],
    ["a backslash after a word", "ask\\@octocat", "ask`@octocat`"],
  ])("wraps %s", (_name, input, expected) => {
    expect(wrapMentions(input)).toBe(expected);
  });

  test("keeps an escaped backslash before a user", () => {
    expect(wrapMentions("\\\\@octocat")).toBe("\\\\`@octocat`");
  });
});

describe("wrapMentions on text that has no mention", () => {
  test.each([
    ["ordinary text", "src/server/a.ts を直しました。"],
    ["a lone at sign", "a @ b"],
    ["an at sign before a symbol", "@-x"],
    ["a decorator-free sentence", "Use `@octocat` as is."],
    ["a hash reference", "see #12"],
    ["an empty text", ""],
  ])("keeps %s", (_name, input) => {
    expect(wrapMentions(input)).toBe(input);
  });
});

describe("wrapMentions on code", () => {
  test.each([
    ["an inline code span", "run `npx @scope/pkg` now"],
    ["a double backtick code span", "run ``a `@x` b`` now"],
    ["a code span over two lines", "run `a\n@octocat b` now"],
    ["a fenced block", "```ts\n@Override\nclass A {}\n```"],
    ["a fenced block with a longer fence", "````\n```\n@octocat\n```\n````"],
    ["a tilde fenced block", "~~~\n@octocat\n~~~"],
    ["a suggestion block", "```suggestion\n@Override\nfoo();\n```"],
    ["a fence that is not closed", "```\n@octocat\nmore"],
    ["a fence indented by three spaces", "   ```\n@octocat\n   ```"],
  ])("keeps %s", (_name, input) => {
    expect(wrapMentions(input)).toBe(input);
  });

  test("wraps a user after a fenced block", () => {
    expect(wrapMentions("```\n@a\n```\n\nping @b")).toBe(
      "```\n@a\n```\n\nping `@b`",
    );
  });

  test("wraps a user directly after a fenced block", () => {
    expect(wrapMentions("```\n@a\n```\nping @b")).toBe(
      "```\n@a\n```\nping `@b`",
    );
  });

  test("wraps a user before a fenced block", () => {
    expect(wrapMentions("ping @b\n```suggestion\n@Override\n```")).toBe(
      "ping `@b`\n```suggestion\n@Override\n```",
    );
  });

  test("does not read a fence that is closed by a shorter fence", () => {
    expect(wrapMentions("````\n```\n@a\n````\n@b")).toBe(
      "````\n```\n@a\n````\n`@b`",
    );
  });

  test("does not read a fence that is closed by the other character", () => {
    expect(wrapMentions("```\n~~~\n@a\n```\n@b")).toBe(
      "```\n~~~\n@a\n```\n`@b`",
    );
  });

  test("does not read a backtick fence whose line has a backtick after it", () => {
    expect(wrapMentions("``` a`b\n@octocat")).toBe("``` a`b\n````@octocat````");
  });

  test("wraps a user after an unpaired backtick", () => {
    expect(wrapMentions("a ` b @octocat")).toBe("a ` b ``@octocat``");
  });

  test("wraps a user after a code span that is closed", () => {
    expect(wrapMentions("`a` @octocat")).toBe("`a` `@octocat`");
  });

  test("wraps with a fence that is longer than any backtick run in the text", () => {
    expect(wrapMentions("``` a`b\n@octocat")).toBe("``` a`b\n````@octocat````");
  });

  test("separates a wrapped user from the code span before it", () => {
    expect(wrapMentions("`a`@octocat")).toBe("`a` `@octocat`");
  });

  test("separates a wrapped user from the code span after it", () => {
    expect(wrapMentions("@octocat`a`")).toBe("`@octocat` `a`");
  });

  test("wraps a user after an escaped backtick", () => {
    expect(wrapMentions("\\`a @octocat `")).toBe("\\`a ``@octocat`` `");
  });
});

describe("wrapMentions on links and addresses", () => {
  test.each([
    ["a link destination", "[a](https://e.com/@octocat)"],
    ["a link destination with parentheses", "[a](https://e.com/a_(@b))"],
    ["an image destination", "![a](https://e.com/@octocat.png)"],
    ["a reference definition", "[a]: https://e.com/@octocat"],
    ["a bare URL", "see https://github.com/@octocat/x ok"],
    ["a www address", "see www.e.com/@octocat ok"],
    ["an e-mail autolink", "see <a@example.com> ok"],
    ["an inline tag attribute", 'see <a href="x" title="@octocat">y</a> ok'],
  ])("keeps %s as it is", (_name, input) => {
    expect(wrapMentions(input)).toBe(input);
  });

  test("keeps a link destination as it is", () => {
    expect(wrapMentions("[a](https://e.com/@octocat) @b")).toBe(
      "[a](https://e.com/@octocat) `@b`",
    );
  });

  test("keeps an escaped parenthesis inside a link destination", () => {
    expect(wrapMentions("[a](x\\)@y) @b")).toBe("[a](x\\)@y) `@b`");
  });

  test("wraps with a longer fence when a link destination has a backtick", () => {
    expect(wrapMentions("[a](b`c) @d")).toBe("[a](b`c) ``@d``");
  });

  test("wraps with a longer fence when a tag has a backtick", () => {
    expect(wrapMentions('see <a title="`x"> @d')).toBe(
      'see <a title="`x"> ``@d``',
    );
  });

  test("keeps a reference definition as it is", () => {
    expect(wrapMentions("a @b\n[x]: https://e.com/@c\nd @e")).toBe(
      "a `@b`\n[x]: https://e.com/@c\nd `@e`",
    );
  });

  test("keeps a bare URL as it is", () => {
    expect(wrapMentions("see https://github.com/@a/b and @c")).toBe(
      "see https://github.com/@a/b and `@c`",
    );
  });

  test("keeps an autolink as it is", () => {
    expect(wrapMentions("see <https://e.com/@a> @b")).toBe(
      "see <https://e.com/@a> `@b`",
    );
  });

  test("wraps a user after a link destination that is not closed", () => {
    expect(wrapMentions("[a](b @c")).toBe("[a](b `@c`");
  });

  test("wraps a user in a footnote definition", () => {
    expect(wrapMentions("[^1]: ask @octocat")).toBe("[^1]: ask `@octocat`");
  });
});

describe("wrapMentions on a less-than sign", () => {
  test("wraps a user after a less-than sign that opens no tag", () => {
    expect(wrapMentions("a < @b")).toBe("a < `@b`");
  });

  test("wraps a user between two signs of a comparison", () => {
    expect(wrapMentions("1 < 2 and @b > 0")).toBe("1 < 2 and `@b` > 0");
  });
});

describe("wrapMentions on HTML", () => {
  test("wraps a user in an HTML block with the code element", () => {
    expect(wrapMentions("<div>\n@octocat\n</div>")).toBe(
      "<div>\n<code>@octocat</code>\n</div>",
    );
  });

  test("does not read a fence inside an HTML block", () => {
    expect(wrapMentions("<div>\n```\n@octocat\n```")).toBe(
      "<div>\n```\n<code>@octocat</code>\n```",
    );
  });

  test("ends an HTML block at a blank line", () => {
    expect(wrapMentions("<div>\n\n@octocat")).toBe("<div>\n\n`@octocat`");
  });

  test("reads a fence after an HTML block", () => {
    expect(wrapMentions("<div>\n\n```\n@octocat\n```")).toBe(
      "<div>\n\n```\n@octocat\n```",
    );
  });

  test("wraps a user after a tag on the same line", () => {
    expect(wrapMentions("<b>x</b> @octocat")).toBe(
      "<b>x</b> <code>@octocat</code>",
    );
  });
});

describe("wrapMentions as a whole", () => {
  test("gives the same text when it is applied twice", () => {
    const once = wrapMentions("a @b `@c` &#64;d\n```\n@e\n```");
    expect(wrapMentions(once)).toBe(once);
  });

  test("keeps the line breaks", () => {
    expect(wrapMentions("a @b\n\nc @d\n")).toBe("a `@b`\n\nc `@d`\n");
  });

  test("finishes quickly on a long text", () => {
    const text = "a @b `c` ".repeat(20_000);
    const start = Date.now();

    wrapMentions(text);

    expect(Date.now() - start).toBeLessThan(2000);
  });

  test("finishes quickly on many backticks without a pair", () => {
    const text = "`a``b```c````d".repeat(5000);
    const start = Date.now();

    wrapMentions(text);

    expect(Date.now() - start).toBeLessThan(2000);
  });
});

// GitHub は、描画した後の文字から、通知を見つける。コードと、リンクの中は、見つけない。
// 描画した HTML から、コードとリンクを除いて、`@名前` が残らないことを確かめる。
function visibleMentions(markdown: string): string {
  const html = renderToStaticMarkup(
    createElement(Markdown, { remarkPlugins: [remarkGfm] }, markdown),
  );
  return (
    html
      .replaceAll(/<pre>[\s\S]*?<\/pre>/g, "")
      .replaceAll(/<code>[\s\S]*?<\/code>/g, "")
      .replaceAll(/<a [^>]*>[\s\S]*?<\/a>/g, "")
      .replaceAll(/<[^>]*>/g, "")
      .match(/@[A-Za-z0-9_]/g)
      ?.join("") ?? ""
  );
}

describe("wrapMentions on the text that GitHub renders", () => {
  test.each([
    ["a plain mention", "@octocat"],
    ["a mention in a quote", "> @octocat"],
    ["a mention in a list", "1. @octocat\n2. @hubot"],
    ["a mention in emphasis", "_@octocat_ and *@hubot*"],
    ["a mention after a code span", "`a`@octocat"],
    ["a mention between two code spans", "`a` @octocat `b`"],
    ["a mention after an unclosed fence marker in text", "a ``` b\n@octocat"],
    ["a mention after a fence with a bad info string", "``` a`b\n@octocat"],
    ["a mention after an indented fence", "     ```\n@octocat"],
    ["a mention after a paragraph line and a fence", "x\n```\n@a\n```\n@b"],
    ["a mention after an unpaired backtick", "`a @octocat"],
    ["a mention between a pair and a lone backtick", "`a` @octocat `b"],
    ["a mention after backticks of every length", "` `` ``` ```` @octocat"],
    ["a mention next to a code span", "`a`@octocat`b`"],
    ["an escaped mention", "\\@octocat"],
    [
      "a mention written with a reference",
      "&#64;octocat &#x40;hubot &commat;a",
    ],
    ["a mention in a table", "| a |\n| - |\n| @octocat |"],
    ["a mention with a version", "octocat@2 and a@b.com"],
    ["a mention in a footnote", "x[^1]\n\n[^1]: @octocat"],
    ["a mention in a task list", "- [ ] @octocat"],
  ])("leaves no mention in %s", (_name, input) => {
    expect(visibleMentions(wrapMentions(input))).toBe("");
  });

  test("leaves a mention that is not wrapped visible, which proves the check", () => {
    expect(visibleMentions("@octocat")).toBe("@o");
  });

  test("keeps the code in a suggestion block as it is", () => {
    const suggestion = "```suggestion\n@Override\nvoid f() {}\n```";
    expect(wrapMentions(`Use this.\n\n${suggestion}`)).toBe(
      `Use this.\n\n${suggestion}`,
    );
  });
});
