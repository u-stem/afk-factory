import { describe, expect, test } from "bun:test";

import {
  crossTagMentions,
  escapeTagEdits,
  htmlEdits,
  htmlHasMention,
  isLiteralTag,
  openElements,
  tokenizeHtml,
} from "@/server/domain/post-markdown-html";

function span(text: string) {
  return { start: 0, end: text.length };
}

function tokens(text: string): string[] {
  return tokenizeHtml(text, span(text)).map(
    (token) => `${token.kind}:${text.slice(token.start, token.end)}`,
  );
}

describe("tokenizeHtml", () => {
  test("splits text, tags and a comment", () => {
    expect(tokens("a<b>c<!-- d -->e</b>")).toEqual([
      "text:a",
      "tag:<b>",
      "text:c",
      "comment:<!-- d -->",
      "text:e",
      "tag:</b>",
    ]);
  });

  test("reads a comment that is not closed up to the end", () => {
    expect(tokens("a<!-- b")).toEqual(["text:a", "comment:<!-- b"]);
  });

  test("reads an empty comment", () => {
    expect(tokens("<!-->x")).toEqual(["comment:<!-->", "text:x"]);
  });

  test("reads a comment that closes after the range as not closed", () => {
    expect(
      tokenizeHtml("<!-- a --> b", { start: 0, end: 8 }).map((token) => [
        token.kind,
        token.end,
      ]),
    ).toEqual([["comment", 8]]);
  });

  test("reads a processing instruction as a stray less-than sign", () => {
    expect(tokens("<?x>")).toEqual(["lt:<", "text:?x>"]);
  });

  test("reads a declaration as a stray less-than sign", () => {
    expect(tokens("<!DOCTYPE x>")).toEqual(["lt:<", "text:!DOCTYPE x>"]);
  });

  test("reads a tag that is not closed as a stray less-than sign", () => {
    expect(tokens("<a b")).toEqual(["lt:<", "text:a b"]);
  });

  test("reads many tags that are not closed in a short time", () => {
    const text = "<a ".repeat(20_000);
    expect(tokenizeHtml(text, span(text)).length).toBe(40_000);
  });

  test("reads a less-than sign that does not start a tag as text", () => {
    expect(tokens("a < b <3")).toEqual(["text:a < b <3"]);
  });

  test("reads a tag that closes after the range as not closed", () => {
    expect(
      tokenizeHtml("<a b> c", { start: 0, end: 3 }).map((token) => token.kind),
    ).toEqual(["lt", "text"]);
  });

  test("reads only the range", () => {
    expect(
      tokenizeHtml("<b>x</b>", { start: 3, end: 4 }).map((token) => token.kind),
    ).toEqual(["text"]);
  });
});

describe("isLiteralTag", () => {
  test.each([
    "<img src=x>",
    "<IMG>",
    "<picture>",
    "</picture>",
    "<source srcset=y>",
    "<video>",
    "<audio>",
    "<script>",
    "</style>",
    "<textarea>",
    "<img/>",
  ])("%s is a tag that becomes text", (tag) => {
    expect(isLiteralTag(tag)).toBe(true);
  });

  test.each(["<b>", "<imgx>", "<a href=x>", "<div>"])(
    "%s stays a tag",
    (tag) => {
      expect(isLiteralTag(tag)).toBe(false);
    },
  );
});

describe("htmlEdits", () => {
  test("wraps a name in the text", () => {
    const text = "<div>@a</div>";
    expect(htmlEdits(text, span(text)).mentions).toEqual([
      { start: 5, end: 7, text: "<code>@a</code>" },
    ]);
  });

  test("does not wrap a name inside a code element", () => {
    const text = "<code>@a</code> @b";
    expect(
      htmlEdits(text, span(text)).mentions.map((edit) => edit.start),
    ).toEqual([16]);
  });

  test("wraps a name again after a code element closes", () => {
    const text = "<code>x</code>@a";
    expect(htmlEdits(text, span(text)).mentions.length).toBe(1);
  });

  test("wraps a name that is written as a reference", () => {
    const text = "&#64octocat";
    expect(htmlEdits(text, span(text)).mentions).toEqual([
      { start: 0, end: 11, text: "<code>@octocat</code>" },
    ]);
  });

  test("removes a comment", () => {
    const text = "a<!-- b -->c";
    expect(htmlEdits(text, span(text)).structure).toEqual([
      { start: 1, end: 11, text: "" },
    ]);
  });

  test("turns a stray less-than sign into text", () => {
    const text = "<?x>";
    expect(htmlEdits(text, span(text)).structure).toEqual([
      { start: 0, end: 1, text: "&lt;" },
    ]);
  });

  test("turns a tag that loads something into text", () => {
    const text = "<img src=x>";
    expect(htmlEdits(text, span(text)).structure).toEqual([
      { start: 0, end: 1, text: "&lt;" },
    ]);
  });

  test("leaves an ordinary tag", () => {
    const text = "<b>x</b>";
    expect(htmlEdits(text, span(text)).structure).toEqual([]);
  });

  test("turns the tag between an at sign and a name into text", () => {
    const text = "@<foo>octocat";
    expect(htmlEdits(text, span(text)).structure).toEqual([
      { start: 1, end: 2, text: "&lt;" },
    ]);
  });
});

describe("crossTagMentions", () => {
  function found(text: string): string[] {
    const all = tokenizeHtml(text, span(text));
    return crossTagMentions(text, all).map((token) =>
      text.slice(token.start, token.end),
    );
  }

  test("finds the tags between an at sign and a name", () => {
    expect(found("@<a><b>x")).toEqual(["<a>", "<b>"]);
  });

  test("finds a tag between an at sign that is a reference and a name", () => {
    expect(found("&#64;<a>x")).toEqual(["<a>"]);
  });

  test("finds nothing when a space is between", () => {
    expect(found("@ <a>x")).toEqual([]);
  });

  test("finds nothing when the text after starts with a symbol", () => {
    expect(found("@<a>-x")).toEqual([]);
  });

  test("finds nothing when the text before does not end with an at sign", () => {
    expect(found("a<b>x")).toEqual([]);
  });

  test("finds nothing for a comment between", () => {
    expect(found("@<!-- c -->x")).toEqual([]);
  });

  test("finds nothing in a text without tags", () => {
    expect(found("@x")).toEqual([]);
  });
});

describe("escapeTagEdits", () => {
  test("turns every tag of the range into text", () => {
    const text = "<b>x</b>";
    expect(escapeTagEdits(text, span(text))).toEqual([
      { start: 0, end: 1, text: "&lt;" },
      { start: 4, end: 5, text: "&lt;" },
    ]);
  });
});

describe("htmlHasMention", () => {
  test("finds a name in the text", () => {
    const text = "<div>@a</div>";
    expect(htmlHasMention(text, span(text))).toBe(true);
  });

  test("does not count a name inside a code element", () => {
    const text = "<div><code>@a</code></div>";
    expect(htmlHasMention(text, span(text))).toBe(false);
  });

  test("counts a name after a code element", () => {
    const text = "<code>x</code>@a";
    expect(htmlHasMention(text, span(text))).toBe(true);
  });

  test("does not count a name in a tag", () => {
    const text = '<a href="@a">x</a>';
    expect(htmlHasMention(text, span(text))).toBe(false);
  });

  test("finds a name across a tag", () => {
    const text = "@<foo>a";
    expect(htmlHasMention(text, span(text))).toBe(true);
  });

  test("does not go below zero for a closing code tag alone", () => {
    const text = "</code>@a";
    expect(htmlHasMention(text, span(text))).toBe(true);
  });
});

describe("openElements", () => {
  function open(text: string): readonly string[] {
    return openElements(text, [span(text)]);
  }

  test("gives the elements that are not closed, in the order opened", () => {
    expect(open("<details><summary>x</summary><div>")).toEqual([
      "details",
      "div",
    ]);
  });

  test("gives nothing for closed elements", () => {
    expect(open("<b>x</b>")).toEqual([]);
  });

  test("ignores a name that nobody closes in practice", () => {
    expect(open("<Foo>")).toEqual([]);
  });

  test("ignores a self-closing tag", () => {
    expect(open("<div/>")).toEqual([]);
  });

  test("ignores a closing tag with nothing open", () => {
    expect(open("</div>")).toEqual([]);
  });

  test("closes the elements inside a closed element", () => {
    expect(open("<div><b>x</div>")).toEqual([]);
  });

  test("does not close a pre by another closing tag", () => {
    expect(open("<code><pre></code>")).toEqual(["pre"]);
  });

  test("closes a pre by its own closing tag", () => {
    expect(open("<pre><b></pre>")).toEqual([]);
  });

  test("reads the name in any case", () => {
    expect(open("<DETAILS>")).toEqual(["details"]);
  });

  test("reads a series of ranges", () => {
    const text = "<div> x </div><div>";
    expect(
      openElements(text, [
        { start: 0, end: 5 },
        { start: 8, end: 19 },
      ]),
    ).toEqual(["div"]);
  });
});
