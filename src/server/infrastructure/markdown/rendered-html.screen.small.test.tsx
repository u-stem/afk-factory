import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";

// 画面の説明の読み方(`MarkdownBody` と同じ指定)で描き直して、見える文が変わらないことを確かめる。変換の出力が、画面で隠れる書き方にならないことの物差しである。
// `MarkdownBody` は、ルーターの中でだけ描けるので、同じ指定の `Markdown` を使う。
import {
  DISALLOWED,
  REMARK_PLUGINS,
  SHARED_COMPONENTS,
} from "@/client/features/work-items/components/markdown-prose";
import { toSafeHref } from "@/client/features/work-items/lib/markdown-links";
import { cleanUntrustedText } from "@/server/domain/untrusted-text";
import { markdownOfRenderedHtml } from "@/server/infrastructure/markdown/rendered-html";

function decode(html: string): string {
  return html
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
}

// 行や升目を分ける要素。前後の語は、画面でつながらない。
const BLOCK_TAG =
  /<\/?(?:blockquote|br|details|div|h[1-6]|li|ol|p|summary|table|tbody|td|th|thead|tr|ul)(?=[ />])[^>]*>/g;

// HTML の見える文。地の文は、空白の並びを1つにする。コードのまとまりは、空白も改行も、そのまま比べる。
// チェックの印の読み上げの文は、画面に出ないので除く。
function visible(html: string): readonly string[] {
  return html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .split(/(<pre[^>]*>[\s\S]*?<\/pre>)/)
    .map((part) =>
      part.startsWith("<pre")
        ? decode(part.replace(/<[^>]*>/g, "")).replace(/\n$/, "")
        : decode(part.replace(BLOCK_TAG, " ").replace(/<[^>]*>/g, ""))
            .replace(/\s+/g, " ")
            .trim(),
    )
    .filter((part) => part !== "");
}

function onScreen(markdown: string): readonly string[] {
  return visible(
    renderToStaticMarkup(
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        urlTransform={toSafeHref}
        disallowedElements={DISALLOWED}
        components={SHARED_COMPONENTS}
      >
        {markdown}
      </Markdown>,
    ),
  );
}

// 下は、合成した Issue の本文を、GitHub の `POST /markdown`(gfm)に描かせた答えである。使わない属性は省いた。

// 英語のふつうの Issue。総称型、コード、表、チェックの一覧、入れ子の一覧、引用、リンク。
const ENGLISH = `<h2 dir="auto">Steps to reproduce</h2>
<ol dir="auto">
<li>Run <code class="notranslate">bun dev</code> with <code class="notranslate">Array&lt;string&gt;</code> input</li>
<li>Call <code class="notranslate">map&lt;T&gt;()</code> where a &lt; b &amp;&amp; c &gt; d
<ul class="contains-task-list">
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Incomplete task"> check <code class="notranslate">--flag</code></li>
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" aria-label="Completed task" checked=""> read <em>docs</em> and <strong>rules</strong></li>
</ul>
</li>
</ol>
<blockquote>
<p dir="auto">Quoted: List&lt;Map&lt;String, int&gt;&gt; fails.</p>
</blockquote>
<div class="highlight highlight-source-ts" dir="auto"><pre class="notranslate"><span class="pl-k">const</span> <span class="pl-s1">a</span>: <span class="pl-smi">Array</span><span class="pl-c1">&lt;</span><span class="pl-smi">string</span><span class="pl-c1">&gt;</span> <span class="pl-c1">=</span> <span class="pl-kos">[</span><span class="pl-kos">]</span><span class="pl-kos">;</span>
<span class="pl-c">// &lt;!-- not a comment --&gt;</span></pre></div>
<markdown-accessiblity-table><table role="table">
<thead>
<tr>
<th>option</th>
<th align="right">value</th>
</tr>
</thead>
<tbody>
<tr>
<td><code class="notranslate">a|b</code></td>
<td align="right">x | y</td>
</tr>
</tbody>
</table></markdown-accessiblity-table>
<p dir="auto">See <a href="https://example.com/docs?q=1&amp;lang=en" rel="nofollow">the docs</a> or <a href="https://example.com/a_b?c=1#frag" rel="nofollow">https://example.com/a_b?c=1#frag</a>.</p>`;

// 日本語のふつうの Issue。改行、入れ子の一覧、`~` の打ち消し線(GitHub が描いたまま)、`details`。
const JAPANESE = `<h2 dir="auto">再現手順</h2>
<p dir="auto">検索の欄に「テスト」と入れます。<br>
すると、結果が空になります。</p>
<ul dir="auto">
<li>期待: 3件
<ul dir="auto">
<li>うち <code class="notranslate">Product</code> は1件</li>
</ul>
</li>
<li>実際: 0件</li>
</ul>
<h3 dir="auto">補足</h3>
<p dir="auto"><del>/ws/blog の朝から</del>昼までのログです。</p>
<details>
<summary>ログ</summary>
<pre class="notranslate"><code class="notranslate">Error: boom
    at main (index.ts:1:1)
</code></pre>
</details>`;

// Markdown の記号を、逃がして文字として書いた Issue。
const LOOKALIKES = `<p dir="auto">[ref]: <a href="https://example.com" rel="nofollow">https://example.com</a> "words"</p>
<p dir="auto">\`\`\` words</p>
<p dir="auto">~~~ more</p>
<p dir="auto">&lt;b&gt;bold&lt;/b&gt; &lt;!-- note --&gt; &lt;?php</p>
<p dir="auto"># not heading</p>
<p dir="auto">&gt; not quote</p>
<p dir="auto">- not list</p>
<p dir="auto">+ plus</p>
<p dir="auto">* star</p>
<p dir="auto">1. not ordered</p>
<p dir="auto">text<br>
===</p>
<p dir="auto">text<br>
---</p>
<p dir="auto">__init__ *x* snake_case a * b</p>
<p dir="auto">&amp;amp; &amp;#8203; C:\\Users\\ end\\</p>
<p dir="auto">[x](<a href="https://example.com" rel="nofollow">https://example.com</a>) ![y](<a href="https://example.com" rel="nofollow">https://example.com</a>)</p>
<p dir="auto">a | b<br>
|---|---|</p>
<p dir="auto">:--</p>
<p dir="auto">[^1]: foot</p>
<p dir="auto">wow!<a href="https://example.com/z" rel="nofollow">link</a></p>`;

// GitHub が HTML のまとまりの中でリンクにしなかった住所。後ろに、記号の並びがある。
const UNLINKED = `<div dir="auto">http://example.com/d\\[x](y) www.example.com/e&lt;!--f--&gt;</div>
<details><summary>http://example.com/g</summary>www.example.com/h\`i\`</details>`;

describe("the converted body on the factory's screen", () => {
  test.each([
    ["an English Issue", ENGLISH],
    ["a Japanese Issue", JAPANESE],
    ["text that looks like markup", LOOKALIKES],
    ["addresses that GitHub did not link", UNLINKED],
  ])("shows the same text as GitHub for %s", (_name, html) => {
    expect(onScreen(markdownOfRenderedHtml(html))).toEqual(visible(html));
  });

  test("shows the same text after the body is cleaned again", () => {
    const cleaned = cleanUntrustedText(
      markdownOfRenderedHtml(LOOKALIKES),
      10_000,
    );

    expect(onScreen(cleaned.text)).toEqual(visible(LOOKALIKES));
  });
});
