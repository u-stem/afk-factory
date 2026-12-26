import { describe, expect, test } from "bun:test";

import {
  imageAddressesOfRenderedHtml,
  markdownOfRenderedHtml,
} from "@/server/infrastructure/markdown/rendered-html";

// 下の HTML の多くは、合成した Markdown を GitHub の `POST /markdown`(gfm)に描かせた答えを写したものである。
// 入力の Markdown は、各テストの名前かコメントに書く。

const convert = markdownOfRenderedHtml;

// GitHub が、画像の住所を、自分のサーバーの住所に置き換えたもの。
const CAMO = "https://camo.githubusercontent.com/3fa2b6a5/68747470";

describe("markdownOfRenderedHtml: what GitHub does not show", () => {
  test("leaves no trace of reference definitions, footnotes without a reference, and comments", () => {
    // 入力: text, [//]: # (upsilon), [ref]: https://example.com "phi", [^a[b]: chi, [^unused]: psi, <!-- omega -->, コード
    const html = `<p dir="auto">text</p>

<pre class="notranslate"><code class="notranslate">code
</code></pre>`;

    expect(convert(html)).toBe("text\n\n```\ncode\n```");
  });

  test("keeps a tag that GitHub shows as text", () => {
    // 入力: <script/x>alpha2</script>
    const html = `<p dir="auto">&lt;script/x&gt;alpha2&lt;/script&gt;</p>`;

    expect(convert(html)).toBe("\\<script/x>alpha2\\</script>");
  });

  test("leaves out the title of a link and the alternative text of an image", () => {
    // 入力: [link](https://example.com "beta2") ![gamma2](https://example.com/c.png "delta2")
    const html = `<p dir="auto"><a href="https://example.com" title="beta2" rel="nofollow">link</a> <a target="_blank" rel="noopener noreferrer nofollow" href="${CAMO}"><img src="${CAMO}" alt="gamma2" title="delta2" data-canonical-src="https://example.com/c.png" style="max-width: 100%;"></a></p>`;

    expect(convert(html)).toBe(
      "[link](https://example.com) (image: https://example.com/c.png)",
    );
  });

  test("writes nothing for a link with no text", () => {
    // 入力: [](https://example.com/empty)
    const html = `<p dir="auto"><a href="https://example.com/empty" rel="nofollow"></a></p>`;

    expect(convert(html)).toBe("");
  });

  test("drops the cells that a table row has too many of", () => {
    // 入力: 2列の表の行 | 1 | 2 | epsilon2 |
    const html = `<markdown-accessiblity-table><table role="table">
<thead>
<tr>
<th>a</th>
<th>b</th>
</tr>
</thead>
<tbody>
<tr>
<td>1</td>
<td>2</td>
</tr>
</tbody>
</table></markdown-accessiblity-table>`;

    expect(convert(html)).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |");
  });

  test("drops the fallback parentheses of ruby", () => {
    // 入力: <ruby>kappa<rp>lambda</rp><rt>mu</rt></ruby>
    const html = `<p dir="auto"><ruby>kappa<rp>lambda</rp><rt>mu</rt></ruby></p>`;

    expect(convert(html)).toBe("kappamu");
  });

  test.each([
    [
      "video",
      `a<video src="https://example.com/v.mp4">nu<video>xi</video>o</video>b`,
    ],
    ["audio", "a<audio>omicron</audio>b"],
    ["template", "a<template>rho</template>b"],
    ["svg", `a<svg><path d="x"/><text>pi</text></svg>b`],
    ["style", "a<style>tau</style>b"],
    ["script", "a<script>sigma</script>b"],
    ["button", "a<button>copy</button>b"],
    ["clipboard-copy", "a<clipboard-copy>copy</clipboard-copy>b"],
    ["screen reader text", `a<span class="sr-only">Loading</span>b`],
    ["visually hidden text", `a<span class="visually-hidden">Loading</span>b`],
    ["heading anchor", `a<a class="anchor" href="#x">link</a>b`],
    [
      "heading anchor with the mark of a color scheme",
      `a<a class="anchor" href="#gh-dark-mode-only">link</a>b`,
    ],
    ["footnote back link", `a<a href="#x" data-footnote-backref="">↩</a>b`],
    ["comment", "a<!-- hidden -->b"],
    ["field", `a<input type="text" value="alpha3">b`],
    ["an empty svg", "a<svg/>b"],
  ])("drops %s with what it holds", (_name, html) => {
    expect(convert(`<p>${html}</p>`)).toBe("ab");
  });

  test("keeps the text of an element that it does not know, and no attribute", () => {
    const html = `<p><x-unknown title="t" data-x="d" aria-label="l" id="i" class="c" style="s">shown</x-unknown></p>`;

    expect(convert(html)).toBe("shown");
  });

  test("removes zero-width characters that GitHub emits as they are", () => {
    // 入力: a &#8203;z &lrm;
    const html = `<p dir="auto">a \u200Bz \u200E</p>`;

    expect(convert(html)).toBe("a z");
  });

  test("removes invisible characters before it looks for markup", () => {
    expect(convert("<p>a &lt;\u200B!-- b --&gt;</p>")).toBe("a <\\!-- b -->");
  });

  test("shows a marker instead of the source of math", () => {
    // 入力: inline $a \phantom{secret} b$ and
    const html = `<p dir="auto">inline <math-renderer class="js-inline-math" style="display: inline-block">$a \\phantom{secret} b$</math-renderer> and</p>`;

    expect(convert(html)).toBe("inline (math not included) and");
  });

  test.each([
    ["dark", "text"],
    ["light", "text"],
    ["dark", `<b>bold</b> <img src="https://e.com/a.png">`],
  ])(
    "shows a marker instead of a link that only one color scheme shows (%s, %s)",
    (scheme, inner) => {
      const html = `<p>Before <a href="https://e.com/#gh-${scheme}-mode-only">${inner}</a> after</p>`;

      expect(convert(html)).toBe(
        "Before (content for one color scheme not included) after",
      );
    },
  );

  test("shows a marker instead of a link for one color scheme that is nested too deep", () => {
    const html = `${"<div>".repeat(40)}<a href="#gh-dark-mode-only">text</a>${"</div>".repeat(40)}`;

    expect(convert(html)).toContain(
      "(content for one color scheme not included)",
    );
  });

  test("keeps a link whose address only holds the mark of a color scheme", () => {
    const html = `<p><a href="https://e.com/#gh-dark-mode-only-guide">text</a></p>`;

    expect(convert(html)).toBe(
      "[text](https://e.com/#gh-dark-mode-only-guide)",
    );
  });

  test("shows a marker instead of the source of a diagram", () => {
    // 入力: mermaid の囲み。`%%` の行は、図に描かれない。
    const html = `<section class="js-render-needs-enrichment render-needs-enrichment position-relative" data-type="mermaid" aria-label="mermaid rendered output container">
  <div class="js-render-enrichment-target" data-plain="graph TD">
    <div class="render-plaintext-hidden" dir="auto">
      <pre lang="mermaid" aria-label="Raw mermaid code" class="notranslate">graph TD
%% theta2
A--&gt;B
</pre>
    </div>
  </div>
  <span class="js-render-enrichment-loader"><span class="sr-only">Loading</span></span>
</section>`;

    expect(convert(html)).toBe("(diagram not included)");
  });
});

describe("markdownOfRenderedHtml: structure", () => {
  test("writes headings at their levels", () => {
    expect(convert(`<h1 dir="auto">One</h1><h6>Six <code>x</code></h6>`)).toBe(
      "# One\n\n###### Six `x`",
    );
  });

  test("keeps the line breaks of a paragraph", () => {
    const html = `<p dir="auto">検索の欄に「テスト」と入れます。<br>
すると、結果が空になります。</p>`;

    expect(convert(html)).toBe(
      "検索の欄に「テスト」と入れます。\nすると、結果が空になります。",
    );
  });

  test("writes nested lists with their numbering and task boxes", () => {
    const html = `<ol dir="auto">
<li>Run <code class="notranslate">bun dev</code></li>
<li>Call it
<ul class="contains-task-list">
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Incomplete task"> check</li>
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Completed task" checked=""> read <em>docs</em> and <strong>rules</strong></li>
</ul>
</li>
</ol>`;

    expect(convert(html)).toBe(
      "1. Run `bun dev`\n2. Call it\n   - [ ] check\n   - [x] read docs and rules",
    );
  });

  test("starts an ordered list at its start number", () => {
    const html = `<ol start="3" dir="auto"><li>three</li><li>four</li></ol>`;

    expect(convert(html)).toBe("3. three\n4. four");
  });

  test("starts at one when the start number is not a number", () => {
    expect(convert(`<ol start="x"><li>a</li></ol>`)).toBe("1. a");
  });

  test("separates a nested list that does not start at one", () => {
    const html = `<ul><li>a<ol start="3"><li>b</li></ol></li></ul>`;

    expect(convert(html)).toBe("- a\n\n  3. b");
  });

  test("separates the paragraphs of a list item", () => {
    const html = `<ul><li><p>a</p><p>b</p></li></ul>`;

    expect(convert(html)).toBe("- a\n\n  b");
  });

  test("leaves out an empty list item", () => {
    expect(convert(`<ol><li></li><li>b</li></ol>`)).toBe("2. b");
  });

  test("writes nothing for an empty list", () => {
    expect(convert(`<ul></ul>`)).toBe("");
  });

  test("keeps text that is in a list outside its items", () => {
    expect(convert(`<ul><li>a</li>stray</ul>`)).toBe("- a\n\nstray");
  });

  test("keeps a list item that is outside a list", () => {
    expect(convert(`<li>a</li><li>b</li>`)).toBe("a\n\nb");
  });

  test.each([
    ["heading", "<h2> </h2>"],
    ["table", "<table></table>"],
  ])("writes nothing for an empty %s", (_name, html) => {
    expect(convert(html)).toBe("");
  });

  test("writes block quotes", () => {
    const html = `<blockquote>
<p dir="auto">one</p>
<blockquote><p>two</p></blockquote>
</blockquote>`;

    expect(convert(html)).toBe("> one\n>\n> > two");
  });

  test("writes nothing for an empty block quote", () => {
    expect(convert(`<blockquote> </blockquote>`)).toBe("");
  });

  test("takes the language of a code block from the class that GitHub adds", () => {
    const html = `<div class="highlight highlight-source-ts" dir="auto"><pre class="notranslate"><span class="pl-k">const</span> <span class="pl-s1">a</span>: <span class="pl-smi">Array</span><span class="pl-c1">&lt;</span><span class="pl-smi">string</span><span class="pl-c1">&gt;</span>
<span class="pl-c">// &lt;!-- not a comment --&gt;</span></pre></div>`;

    expect(convert(html)).toBe(
      "```ts\nconst a: Array<string>\n// <!-- not a comment -->\n```",
    );
  });

  test.each([
    ["a class of another kind", "highlight highlight-text-html-basic"],
    ["a long name", `highlight highlight-source-${"a".repeat(30)}`],
    ["an unsafe name", "highlight highlight-source-a`b"],
  ])("writes no language for %s", (_name, className) => {
    expect(convert(`<div class="${className}"><pre>x</pre></div>`)).toBe(
      "```\nx\n```",
    );
  });

  test("writes no language from the lang attribute", () => {
    // 入力: ```evil-lang"x
    const html = `<pre lang="evil-lang&quot;x" class="notranslate"><code class="notranslate">q
</code></pre>`;

    expect(convert(html)).toBe("```\nq\n```");
  });

  test("makes the fence longer than any run of backticks inside", () => {
    const html = "<pre><code>````\n```\n</code></pre>";

    expect(convert(html)).toBe("`````\n````\n```\n`````");
  });

  test("keeps the indentation and the line breaks of code", () => {
    const html = `<pre>
  a<br>b <img src="https://example.com/x.png">
</pre>`;

    expect(convert(html)).toBe(
      "```\n  a\nb (image: https://example.com/x.png)\n```",
    );
  });

  test("writes nothing for an empty code block", () => {
    expect(convert("<pre>\n</pre>")).toBe("");
  });

  test("writes a code block inside a list item inside a quote", () => {
    const html = `<blockquote><ul><li><pre>a

b</pre></li></ul></blockquote>`;

    expect(convert(html)).toBe("> - ```\n>   a\n>\n>   b\n>   ```");
  });

  test("makes the backticks of inline code longer than any run inside", () => {
    // 入力: `` a`b ``
    expect(convert(`<p><code>a\`b</code></p>`)).toBe("``a`b``");
  });

  test.each([
    ["starts with a backtick", "`a", "`` `a ``"],
    ["has spaces on both sides", " a ", "`  a  `"],
    ["is only a space", " ", ""],
    ["is empty", "", ""],
  ])("writes inline code that %s", (_name, content, expected) => {
    expect(convert(`<p><code>${content}</code></p>`)).toBe(expected);
  });

  test("keeps two pieces of inline code apart", () => {
    expect(convert("<p><code>a</code><code>b</code></p>")).toBe("`a` `b`");
  });

  test("leaves out the color chip of inline code", () => {
    const html = `<p><code class="notranslate">#ff0000<span class="ml-1" style="background-color: #ff0000;"></span></code></p>`;

    expect(convert(html)).toBe("`#ff0000`");
  });

  test("writes a table and escapes the pipes in its cells", () => {
    const html = `<table><thead><tr><th>option</th><th align="right">value</th></tr></thead>
<tbody><tr><td><code class="notranslate">a|b</code></td><td align="right">x | y</td></tr></tbody></table>`;

    expect(convert(html)).toBe(
      "| option | value |\n| --- | --- |\n| `a\\|b` | x \\| y |",
    );
  });

  test("keeps the blocks of a cell on the line of its row", () => {
    const html = `<table><tbody><tr><td>
<div class="highlight highlight-source-shell"><pre class="notranslate"><span class="pl-c1">echo</span> hi</pre></div>
<ul dir="auto">
<li>in cell</li>
<li>two<br>lines</li>
</ul>
</td><td><table><tr><td>inner</td></tr></table></td></tr></tbody></table>`;

    expect(convert(html)).toBe(
      "| `echo hi` in cell two lines | inner |\n| --- | --- |",
    );
  });

  test("writes a backslash before a pipe in the code of a cell as text", () => {
    const html = `<table><tr><th><code>a\\|b</code></th><th>c</th></tr></table>`;

    expect(convert(html)).toBe("| a\\\\\\|b | c |\n| --- | --- |");
  });

  test("widens the header for a row with more cells", () => {
    const html = `<table><tr><th>a</th></tr><tr><td>1</td><td>2</td></tr></table>`;

    expect(convert(html)).toBe("| a |  |\n| --- | --- |\n| 1 | 2 |");
  });

  test("keeps the text of a table outside its rows", () => {
    const html = `<table><caption>cap</caption><tr></tr><tbody>loose<tr><td>one</td></tr></tbody></table>`;

    expect(convert(html)).toBe("cap\n\nloose\n\n| one |\n| --- |");
  });

  test("keeps the text of a row outside its cells", () => {
    const html = `<table><tr>loose<td>one</td></tr></table>`;

    expect(convert(html)).toBe("loose\n\n| one |\n| --- |");
  });

  test("keeps a cell that is outside a table", () => {
    expect(convert("<td>a</td><th>b</th>")).toBe("a\n\nb");
  });

  test("separates the words of blocks that Markdown has no form for", () => {
    const html = `<dl><dt>term</dt><dd>def</dd></dl>
<div dir="auto">first<div dir="auto">second</div>third</div>`;

    expect(convert(html)).toBe("term\n\ndef\n\nfirst\n\nsecond\n\nthird");
  });

  test("writes the summary of details and what they hold", () => {
    const html = `<details>
<summary>ログ</summary>
<pre class="notranslate"><code class="notranslate">Error: boom
    at main (index.ts:1:1)
</code></pre>
</details>`;

    expect(convert(html)).toBe(
      "ログ\n\n```\nError: boom\n    at main (index.ts:1:1)\n```",
    );
  });

  test("goes through an inline element that holds blocks", () => {
    expect(convert("<em><p>a</p></em>")).toBe("a");
  });

  test("marks text that is struck through", () => {
    expect(convert("<p>do <del>not</del> go <s>a<del>b</del></s></p>")).toBe(
      "do ~~not~~ go ~~ab~~",
    );
  });

  test("writes no mark for struck through space", () => {
    expect(convert("<p>a<del> </del>b<strike></strike></p>")).toBe("a b");
  });

  test("writes a footnote with its number and without its back link", () => {
    const html = `<p dir="auto">foot<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref="" aria-describedby="footnote-label">1</a></sup></p>
<section data-footnotes="" class="footnotes"><h2 id="footnote-label" class="sr-only" dir="auto">Footnotes</h2>
<ol dir="auto">
<li id="user-content-fn-1">
<p dir="auto">note <a href="#user-content-fnref-1" data-footnote-backref="" aria-label="Back to reference 1" class="data-footnote-backref">↩</a></p>
</li>
</ol>
</section>`;

    expect(convert(html)).toBe("foot\\[1]\n\n1. note");
  });
});

describe("markdownOfRenderedHtml: links and images", () => {
  test("writes a link as its text and its address", () => {
    const html = `<p><a href="https://example.com/?a=1&amp;b=2" rel="nofollow">amp</a> <a href="mailto:x@example.com">mail</a></p>`;

    expect(convert(html)).toBe(
      "[amp](https://example.com/?a=1&b=2) [mail](mailto:x@example.com)",
    );
  });

  test.each([
    [
      "the address itself",
      "https://example.com/a_b?c=1#frag",
      "https://example.com/a_b?c=1#frag",
      "<https://example.com/a_b?c=1#frag>",
    ],
    [
      "the address without its scheme",
      "http://www.example.com",
      "www.example.com",
      "[www.example.com](http://www.example.com)",
    ],
    [
      "a mail address",
      "mailto:x@example.com",
      "x@example.com",
      "[x@example.com](mailto:x@example.com)",
    ],
  ])(
    "writes a link whose text is %s so that its end is known",
    (_name, href, text, expected) => {
      expect(convert(`<p><a href="${href}">${text}</a></p>`)).toBe(expected);
    },
  );

  test("writes only the text of an anchor without an address", () => {
    expect(convert("<p><a>text</a></p>")).toBe("text");
  });

  test.each([
    ["a relative address", "/rel"],
    ["an address of another scheme", "ftp://example.com/"],
    ["a script address", "javascript:alert(1)"],
    ["no address", ""],
  ])("writes only the text of a link with %s", (_name, href) => {
    expect(convert(`<p><a href="${href}">text</a></p>`)).toBe("text");
  });

  test("writes only the name of a mention", () => {
    const html = `<p><a class="user-mention notranslate" data-hovercard-type="user" href="https://github.com/someone">@someone</a> <a class="team-mention" href="https://github.com/orgs/o/teams/t">@o/t</a></p>`;

    expect(convert(html)).toBe("@someone @o/t");
  });

  test("keeps the address of an issue link", () => {
    const html = `<p>Closes <a class="issue-link js-issue-link" data-url="https://github.com/cli/cli/issues/3" href="https://github.com/cli/cli/pull/3">#3</a></p>`;

    expect(convert(html)).toBe(
      "Closes [#3](https://github.com/cli/cli/pull/3)",
    );
  });

  test("writes a link whose text is code", () => {
    const html = `<p><a href="https://example.com/c"><code>code</code></a> <a href="https://example.com/p_(x)">a]b</a></p>`;

    expect(convert(html)).toBe(
      "[`code`](https://example.com/c) [a\\]b](https://example.com/p_%28x%29)",
    );
  });

  test("escapes no bracket of code in the text of a link", () => {
    const html = `<p><a href="https://example.com/"><code>a[0]</code></a></p>`;

    expect(convert(html)).toBe("[`a[0]`](https://example.com/)");
  });

  test("keeps the text of a link on one line", () => {
    const html = `<p><a href="https://example.com/">^a<br>b</a></p>`;

    expect(convert(html)).toBe("[\\^a b](https://example.com/)");
  });

  test("escapes a mark that would turn a link into an image", () => {
    const html = `<p>wow!<a href="https://example.com/z" rel="nofollow">link</a></p>`;

    expect(convert(html)).toBe("wow\\![link](https://example.com/z)");
  });

  test("keeps an address that GitHub did not link from becoming a link", () => {
    // 入力: <div>http://example.com/d\[x](y) www.example.com/e</div>
    const html = `<div dir="auto">http://example.com/d\\[x](y) www.example.com/e</div>`;

    expect(convert(html)).toBe(
      "http\\://example.com/d\\\\\\[x](y) www\\.example.com/e",
    );
  });

  test("escapes an opening bracket that an element follows", () => {
    expect(convert("<p>&lt;<code>@o&gt;</code></p>")).toBe("\\<`@o>`");
  });

  test("escapes no mark again that is already escaped", () => {
    const html = `<p>&lt;!<a href="https://example.com/">x</a></p>`;

    expect(convert(html)).toBe("<\\![x](https://example.com/)");
  });

  test("drops the query of an image address that holds a token", () => {
    const address =
      "https://private-user-images.githubusercontent.com/1/2.png?jwt=abc.def";
    const html = `<p><a href="${address}"><img src="${address}" alt="image"></a></p>`;

    expect(convert(html)).toBe(
      "(image: https://private-user-images.githubusercontent.com/1/2.png)",
    );
  });

  test.each([
    ["a signature", "X-Amz-Signature=abc"],
    ["a token", "token=abc"],
  ])("drops a query with %s from any image address", (_name, query) => {
    const html = `<p><img src="https://example.com/a.png?${query}"></p>`;

    expect(convert(html)).toBe("(image: https://example.com/a.png)");
  });

  test("keeps the query of an image address without a token", () => {
    const html = `<p><img src="${CAMO}" data-canonical-src="https://img.example.com/~b?style=flat*&amp;x=a b"></p>`;

    expect(convert(html)).toBe(
      "(image: https://img.example.com/%7Eb?style=flat%2A&x=a%20b)",
    );
  });

  test.each([
    ["no address", "<img>"],
    ["data in the address", `<img src="data:image/png;base64,AAAA">`],
    ["a relative address", `<img src="/a.png">`],
  ])("writes a bare marker for an image with %s", (_name, html) => {
    expect(convert(`<p>${html}</p>`)).toBe("(image)");
  });

  test("keeps where an image links to", () => {
    const html = `<p><a href="https://example.com/dest"><img src="${CAMO}" alt="badge" data-canonical-src="https://example.com/b.svg"></a></p>`;

    expect(convert(html)).toBe(
      "[(image: https://example.com/b.svg)](https://example.com/dest)",
    );
  });
});

describe("markdownOfRenderedHtml: text that looks like markup", () => {
  test.each([
    ["a reference definition", `[ref]: x "words"`, `\\[ref]: x "words"`],
    ["a fence of backticks", "``` words", "\\`\\`\\` words"],
    ["a fence of tildes", "~~~ more", "\\~\\~\\~ more"],
    ["a tag", "&lt;b&gt;bold&lt;/b&gt;", "\\<b>bold\\</b>"],
    ["a comment", "&lt;!-- note --&gt;", "<\\!-- note -->"],
    ["a processing instruction", "&lt;?php", "<\\?php"],
    ["a comparison", "a &lt; b &gt; c", "a < b > c"],
    ["a mail address in brackets", "&lt;-@o&gt;", "\\<-@o>"],
    ["a heading", "# not heading", "\\# not heading"],
    ["a quote", "&gt; not quote", "\\> not quote"],
    ["a list", "- not list", "\\- not list"],
    ["a list with a plus", "+ plus", "\\+ plus"],
    ["a list with a star", "* star", "\\* star"],
    ["an ordered list", "1. not ordered", "1\\. not ordered"],
    ["a rule", "- - -", "\\- - -"],
    ["a delimiter row", "|---|---|", "\\|---|---|"],
    ["a column mark", ":--", "\\:--"],
    ["emphasis", "__init__ *x*", "\\_\\_init\\_\\_ \\*x\\*"],
    ["names and products", "snake_case a * b", "snake_case a * b"],
    [
      "a reference",
      "&amp;amp; &amp;#8203; &amp;#x3C;",
      "\\&amp; \\&#8203; \\&#x3C;",
    ],
    ["a plain ampersand", "a &amp; b &amp;c d", "a & b &c d"],
    ["backslashes", "C:\\Users\\ a\\*b end\\", "C:\\Users\\ a\\\\\\*b end\\\\"],
    ["a link", "[x](y)", "\\[x](y)"],
    ["a backslash at the end after space", "a\\ ", "a\\\\"],
    ["a list with a star after space", " * x", "\\* x"],
    ["a rule of stars", " * * *", "\\* * \\*"],
  ])("escapes %s", (_name, html, expected) => {
    expect(convert(`<p>${html}</p>`)).toBe(expected);
  });

  test("escapes an underline that would make a heading", () => {
    expect(convert("<p>text<br>\n===</p>")).toBe("text\n\\===");
  });

  test("escapes markup that is split across elements", () => {
    expect(convert("<p><span>&lt;</span><span>!-- x</span></p>")).toBe(
      "<\\!-- x",
    );
  });

  test("escapes a closing mark of a heading", () => {
    expect(convert("<h2>C #</h2>")).toBe("## C \\#");
  });

  test("decodes the references that GitHub writes", () => {
    const html = `<p>&quot;q&quot; &apos;r&#39;s&#x27; a&nbsp;b &#999999999; &notanentity;</p>`;

    expect(convert(html)).toBe(`"q" 'r's' a\u00A0b \uFFFD \\&notanentity;`);
  });
});

// GitHub が、書き手の書いた属性と要素を残して描いた HTML。住所の後ろの長い値は省いた。
describe("markdownOfRenderedHtml: what an author can write", () => {
  test.each([
    [
      // 入力: Do <a href="#x" data-footnote-backref>not</a> remove
      "keeps the word of an anchor that claims to be a back link",
      `<p dir="auto">Do <a href="#user-content-x-fbfc" data-footnote-backref="" class="data-footnote-backref">not</a> remove</p>`,
      "Do not remove",
    ],
    [
      "keeps the address of such an anchor",
      `<p dir="auto"><a href="https://example.com/-fbfc" data-footnote-backref="" rel="nofollow" class="data-footnote-backref">kept</a></p>`,
      "[kept](https://example.com/-fbfc)",
    ],
    [
      "keeps an image inside such an anchor",
      `<p><a href="#x" data-footnote-backref="">↩<img src="https://example.com/a.png"></a></p>`,
      "↩(image: https://example.com/a.png)",
    ],
    [
      "drops the numbered back link that GitHub writes",
      `<p>note <a href="#x" data-footnote-backref="">↩</a> <a href="#y" data-footnote-backref="">↩<sup>2</sup></a></p>`,
      "note",
    ],
    [
      // 入力: Do <a href="https://example.com/w" data-footnote-ref>not</a> remove <sup><a data-footnote-ref href="#y">never</a></sup>
      "keeps the link of an anchor that claims to be a footnote reference",
      `<p dir="auto">Do <a href="https://example.com/w-deca" data-footnote-ref="" rel="nofollow">not</a> remove <sup><a data-footnote-ref="" href="#user-content-y-deca">never</a></sup></p>`,
      "Do [not](https://example.com/w-deca) remove ^never",
    ],
  ])("%s", (_name, html, expected) => {
    expect(convert(html)).toBe(expected);
  });

  test("marks struck through blocks", () => {
    // 入力: <del> の中の、一覧
    const html = `<del>
<ul dir="auto">
<li>drop the table</li>
<li>and the index</li>
</ul>
</del>`;

    expect(convert(html)).toBe(
      "(struck through)\n\n- drop the table\n- and the index\n\n(end of struck through)",
    );
  });

  test("marks struck through paragraphs and code", () => {
    // 入力: <s> の中の、段落とコード
    const html = `<s>
<p dir="auto">paragraph one</p>
<pre class="notranslate"><code class="notranslate">code
</code></pre>
</s>`;

    expect(convert(html)).toBe(
      "(struck through)\n\nparagraph one\n\n```\ncode\n```\n\n(end of struck through)",
    );
  });

  test("marks the items that are struck through inside a list", () => {
    // 入力: <ul><del><li>inside list</li></del></ul>
    const html = `<ol dir="auto"><li>a</li><del><li>inside list</li></del><li>c</li></ol>`;

    expect(convert(html)).toBe(
      "1. a\n2. (struck through)\n\n   inside list\n\n   (end of struck through)\n3. c",
    );
  });

  test("writes no mark around struck through blocks that show nothing", () => {
    expect(convert("<del><p> </p></del>")).toBe("");
  });

  test("marks struck through text below the depth limit", () => {
    const html = `${"<div>".repeat(40)}<del>x</del>${"</div>".repeat(40)}`;

    expect(convert(html)).toBe("(struck through) x (end of struck through)");
  });

  test("marks struck through text in a code block", () => {
    expect(convert("<pre>a <del>no</del> <s> </s></pre>")).toBe(
      "```\na ~~no~~  \n```",
    );
  });

  test("writes a quoted permalink as a code block that keeps its indentation", () => {
    // 入力: 公開の commit の行を指す URL だけの行。GitHub は、その行の引用を埋め込む。
    const html = `<p dir="auto">See:</p>
<p dir="auto"></p><div class="Box Box--condensed my-2">
  <div class="Box-header f6">
    <p class="mb-0 text-bold">
      <a href="https://github.com/cli/cli/blob/e2973453b5cd77df1b246a6147bbed6b47e4ce1c/cmd/gh/main.go#L30-L36">cli/cmd/gh/main.go</a>
    </p>
    <p class="mb-0 color-fg-muted">
        Lines 30 to 36
      in
      <a data-pjax="true" class="commit-tease-sha Link--inTextBlock" href="/cli/cli/commit/e2973453b5cd77df1b246a6147bbed6b47e4ce1c">e297345</a>
    </p>
  </div>
  <div itemprop="text" class="Box-body p-0 blob-wrapper blob-wrapper-embedded data">
    <table class="highlight tab-size mb-0 js-file-line-container" data-tab-size="8" data-paste-markdown-skip="">

        <tbody><tr class="border-0">
          <td id="L30" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="30"></td>
          <td id="LC30" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line"> 	<span class="pl-s">"github.com/mgutz/ansi"</span> </td>
        </tr>

        <tr class="border-0">
          <td id="L31" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="31"></td>
          <td id="LC31" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line"> 	<span class="pl-s">"github.com/spf13/cobra"</span> </td>
        </tr>

        <tr class="border-0">
          <td id="L32" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="32"></td>
          <td id="LC32" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line"> ) </td>
        </tr>

        <tr class="border-0">
          <td id="L33" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="33"></td>
          <td id="LC33" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line">  </td>
        </tr>

        <tr class="border-0">
          <td id="L34" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="34"></td>
          <td id="LC34" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line"> <span class="pl-k">var</span> <span class="pl-s1">updaterEnabled</span> <span class="pl-c1">=</span> <span class="pl-s">""</span> </td>
        </tr>

        <tr class="border-0">
          <td id="L35" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="35"></td>
          <td id="LC35" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line">  </td>
        </tr>

        <tr class="border-0">
          <td id="L36" class="blob-num border-0 tmp-px-3 py-0 color-bg-default" data-line-number="36"></td>
          <td id="LC36" class="blob-code border-0 tmp-px-3 py-0 color-bg-default blob-code-inner js-file-line"> <span class="pl-k">type</span> <span class="pl-smi">exitCode</span> <span class="pl-smi">int</span> </td>
        </tr>
    </tbody></table>
  </div>
</div>
<p></p>
<p dir="auto">end</p>`;

    expect(convert(html)).toBe(
      [
        "See:",
        "[cli/cmd/gh/main.go](https://github.com/cli/cli/blob/e2973453b5cd77df1b246a6147bbed6b47e4ce1c/cmd/gh/main.go#L30-L36)",
        "Lines 30 to 36 in e297345",
        '```\n\t"github.com/mgutz/ansi"\n\t"github.com/spf13/cobra"\n)\n\nvar updaterEnabled = ""\n\ntype exitCode int\n```',
        "end",
      ].join("\n\n"),
    );
  });

  test("keeps every text of a quoted permalink, whatever holds it", () => {
    const html = `<table class="js-file-line-container">loose<tr><td>a</td><td> b </td></tr></table>`;

    expect(convert(html)).toBe("```\nloose\nab\n```");
  });

  test.each([
    // 入力: <a href="https://example.com/blank">&nbsp;</a> など
    [
      "a no-break space",
      `<a href="https://example.com/blank" rel="nofollow">\u00A0</a>`,
    ],
    [
      "an ideographic space",
      `<a href="https://example.com/wide" rel="nofollow">\u3000</a>`,
    ],
    [
      "a raised space",
      `<a href="https://example.com/sup" rel="nofollow"><sup>\u00A0</sup></a>`,
    ],
    [
      "an image of no width",
      `<a href="https://example.com/hidden" rel="nofollow"><img src="${CAMO}" width="0" data-canonical-src="https://example.com/w.png" style="max-width: 100%;"></a>`,
    ],
  ])("writes no address for a link around %s", (_name, html) => {
    expect(convert(`<p>${html}</p>`)).toBe("");
  });

  test.each([
    ["width and height of zero", `width="0" height="0"`],
    ["a height of zero", `height="0"`],
    ["a width of zero per cent", `width="0%"`],
  ])("writes nothing for an image with %s", (_name, size) => {
    const html = `<p><a target="_blank" href="${CAMO}"><img src="${CAMO}" ${size} data-canonical-src="https://example.com/z.png"></a></p>`;

    expect(convert(html)).toBe("");
  });

  test.each([
    ["a size", `width="1" height="20"`],
    ["a size that is not a number", `width="wide"`],
  ])("keeps an image with %s", (_name, size) => {
    const html = `<p><img src="https://example.com/a.png" ${size}></p>`;

    expect(convert(html)).toBe("(image: https://example.com/a.png)");
  });

  test("keeps a raised or lowered text apart from what it follows", () => {
    // 入力: 10<sup>6</sup> H<sub>2</sub>O x<sup>n+1</sup>
    const html = `<p dir="auto">10<sup>6</sup> H<sub>2</sub>O x<sup>n+1</sup></p>`;

    expect(convert(html)).toBe("10^6 H_2O x^n+1");
  });

  test("keeps a raised text apart in a code block", () => {
    const html = `<pre class="notranslate">10<sup>6</sup> x<sup> </sup>y<sup><a data-footnote-ref="">1</a></sup></pre>`;

    expect(convert(html)).toBe("```\n10^6 x y1\n```");
  });
});

describe("markdownOfRenderedHtml: size", () => {
  test("flattens blocks that are nested very deeply", () => {
    const depth = 50_000;
    const html = `${"<blockquote>".repeat(depth)}deep${"</blockquote>".repeat(depth)}<p>after</p>`;

    expect(convert(html)).toMatch(/^(?:> ){1,40}deep\n\nafter$/);
  });

  test("keeps the words of deeply nested blocks apart", () => {
    const html = `${"<div>".repeat(40)}a<div>b</div>c<br>d<img src="https://example.com/x.png">${"</div>".repeat(40)}`;

    expect(convert(html)).toBe("a\nb\nc\nd(image: https://example.com/x.png)");
  });

  test("keeps the text of an inline element below the depth limit", () => {
    const html = `${"<div>".repeat(40)}a<em>b</em>c${"</div>".repeat(40)}`;

    expect(convert(html)).toBe("abc");
  });

  test("still drops what GitHub does not show below the depth limit", () => {
    const html = `${"<div>".repeat(40)}a<svg><title>t</title></svg>b${"</div>".repeat(40)}`;

    expect(convert(html)).toBe("ab");
  });

  test("converts links nested in one another in a short time", () => {
    const depth = 22;
    const html = `${'<a href="https://example.com/">'.repeat(depth)}x${"</a>".repeat(depth)}`;
    const startedAt = performance.now();

    convert(html);

    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  test("converts a large body in a short time", () => {
    const row = `<li><a href="https://example.com/x">x</a> <code>y</code> &lt;z&gt;</li>`;
    const html = `<ul>${row.repeat(20_000)}</ul><table><tr>${"<td>c</td>".repeat(5_000)}</tr>${"<tr><td>d</td></tr>".repeat(5_000)}</table>`;
    const startedAt = performance.now();

    convert(html);

    expect(performance.now() - startedAt).toBeLessThan(5_000);
  });
});

describe("imageAddressesOfRenderedHtml", () => {
  const PRIVATE = "https://private-user-images.githubusercontent.com/1";

  test("lists the images in order, with their tokens", () => {
    const html = `<p><a href="${PRIVATE}/a.png?jwt=x&amp;v=1"><img src="${PRIVATE}/a.png?jwt=x&amp;v=1"></a></p><details><summary>more</summary><ul><li><img src="https://example.com/b.png"></li></ul></details>`;

    expect(imageAddressesOfRenderedHtml(html)).toEqual([
      { address: `${PRIVATE}/a.png?jwt=x&v=1`, replaceable: false },
      { address: "https://example.com/b.png", replaceable: false },
    ]);
  });

  test("lists an image once when only its token differs", () => {
    const html = `<img src="${PRIVATE}/a.png?jwt=x"><img src="${PRIVATE}/a.png?jwt=y">`;

    expect(imageAddressesOfRenderedHtml(html)).toEqual([
      { address: `${PRIVATE}/a.png?jwt=x`, replaceable: false },
    ]);
  });

  test.each([
    [
      "source",
      `<picture><source srcset="${PRIVATE}/b.png"><img src="${PRIVATE}/a.png"></picture>`,
    ],
    [
      "source for a color scheme, in a link",
      `<picture><source media="(prefers-color-scheme: dark)" srcset="${PRIVATE}/b.png"><a href="#"><img src="${PRIVATE}/a.png"></a></picture>`,
    ],
    [
      "source nested too deep",
      `${"<div>".repeat(40)}<picture><source srcset="${PRIVATE}/b.png"><img src="${PRIVATE}/a.png"></picture>${"</div>".repeat(40)}`,
    ],
    ["srcset", `<img srcset="${PRIVATE}/b.png" src="${PRIVATE}/a.png">`],
    [
      "link that only one color scheme shows",
      `<a href="${PRIVATE}/a.png#gh-dark-mode-only"><b><img src="${PRIVATE}/a.png"></b></a>`,
    ],
    [
      "link that only one color scheme shows, nested too deep",
      `${"<div>".repeat(40)}<a href="#gh-light-mode-only"><img src="${PRIVATE}/a.png"></a>${"</div>".repeat(40)}`,
    ],
  ])(
    "does not vouch for an image that another may replace (%s)",
    (_name, html) => {
      expect(imageAddressesOfRenderedHtml(html)).toEqual([
        { address: `${PRIVATE}/a.png`, replaceable: true },
      ]);
    },
  );

  test("vouches for a replaceable image that is also shown on its own", () => {
    const image = `<img src="${PRIVATE}/a.png">`;
    const html = `<p><picture><source srcset="${CAMO}">${image}</picture></p><p>${image}</p>`;

    expect(imageAddressesOfRenderedHtml(html)).toEqual([
      { address: `${PRIVATE}/a.png`, replaceable: false },
    ]);
  });

  test("vouches for an image for one color scheme that is also shown on its own", () => {
    const html = `<a href="#gh-dark-mode-only"><img src="${PRIVATE}/a.png#gh-dark-mode-only"></a><img src="${PRIVATE}/a.png">`;

    expect(imageAddressesOfRenderedHtml(html)).toEqual([
      { address: `${PRIVATE}/a.png`, replaceable: false },
    ]);
  });

  test("gives the address that the browser reads, not the one that GitHub replaced", () => {
    const html = `<img src="${CAMO}" data-canonical-src="${PRIVATE}/a.png">`;

    expect(imageAddressesOfRenderedHtml(html)).toEqual([
      { address: CAMO, replaceable: false },
    ]);
  });

  test.each([
    ["no width", `<img width="0" src="${PRIVATE}/a.png">`],
    ["no address", "<img alt='a'>"],
    [
      "emoji",
      `<img class="emoji" src="https://github.githubassets.com/images/icons/emoji/octocat.png">`,
    ],
    ["text for screen readers", `<p class="sr-only"><img src="${CAMO}"></p>`],
    ["comment", `<!-- <img src="${PRIVATE}/a.png"> -->`],
    ["address of a link", `<a href="${PRIVATE}/a.png">a</a>`],
  ])("leaves out what is not an image on the page (%s)", (_name, html) => {
    expect(imageAddressesOfRenderedHtml(html)).toEqual([]);
  });
});
