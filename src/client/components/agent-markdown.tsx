import type { ComponentProps } from "react";
import Markdown from "react-markdown";

import {
  DISALLOWED,
  proseClassName,
  type ProseSize,
  REMARK_PLUGINS,
  SHARED_COMPONENTS,
} from "@/client/components/markdown-prose";
import { remarkLiteralFootnotes } from "@/client/lib/agent-footnotes";
import { rehypeAgentText } from "@/client/lib/agent-text";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";
import { rehypeSyntaxHighlight } from "@/client/lib/syntax-highlight";

// 脚注は、書かれたとおりの文字にする。GFM の脚注を描くと、同じ `id` と、押せないリンクの行き先が残るため(`remarkLiteralFootnotes`)。
const REMARK_PLUGINS_FOR_AGENT = [...REMARK_PLUGINS, remarkLiteralFootnotes];

type RehypePlugins = NonNullable<
  ComponentProps<typeof Markdown>["rehypePlugins"]
>;

/** 文の見出しの h1 を置く段。置く場所の見出しの、すぐ下の段にする(`demoteHeadings`)。 */
export type HeadingBase = 2 | 3 | 4;

// リンクを文字に替える変換を、最初に置く。文節の切れ目は、替えた後の文字に入れる。
// 変換の選びは、見出しを置く段ごとに1つずつ作る。描くたびに作り直さないため。
const REHYPE_PLUGINS = {
  2: [
    [rehypeAgentText, { base: 2 }],
    rehypePhraseBreaks,
    rehypeSyntaxHighlight,
  ],
  3: [
    [rehypeAgentText, { base: 3 }],
    rehypePhraseBreaks,
    rehypeSyntaxHighlight,
  ],
  4: [
    [rehypeAgentText, { base: 4 }],
    rehypePhraseBreaks,
    rehypeSyntaxHighlight,
  ],
} satisfies Record<HeadingBase, RehypePlugins>;

// リンクは、変換(`rehypeAgentText`)が文字に替える。変換が取りこぼしても、リンクは描かない。
// 画像は、`MarkdownBody` と同じく出さない。
const DISALLOWED_ELEMENTS = [...DISALLOWED, "a"];

// どの属性の URL も残さない。リンクと画像を描かないので、残る URL はないはずだが、念のため。
const dropUrl = () => undefined;

/**
 * エージェントが書いた文を、Markdown(GFM)として出す。説明(`MarkdownBody`)と同じ字組みで描く。
 *
 * エージェントの出力は、信頼しないデータである。リンクの行き先は、エージェントが選べる値なので、押せるリンクを出さない。
 * リンクと自動リンク(`https://…`、`www.…`)は、書かれた文字を、そのまま文字として出す。行き先が文字と違えば、後ろに ` (行き先)` を添える。
 * 画像は出さず、画像の代わりの文字も出さない。生の HTML は解釈せず、文字として出す。
 * 脚注(`[^1]`)は、脚注として描かず、書かれたとおりの文字で出す。
 * 見出しは、置く場所の見出しの下に収まるよう下げる(`headingBase`)。調査内容の本文の見出しが、調査内容の題より目立たないようにするため。
 * 囲みコードの色分けと、文節の切れ目の改行は、説明と同じである。
 *
 * @param source Markdown の文。
 * @param headingBase 文の見出しの一番上の段。ページの見出し(h1)の直下なら 2、章の見出し(h2)の下なら 3、調査内容の題(h3)の下なら 4。
 * @param size 文字の大きさ。省くと説明と同じ大きさで、`item` は箇条書きの1項目に使う版、`card` はカードの中の小さな字(13px)の版、`body` は作業ログの文と同じ読む大きさの版、`chat` はアシスタントの答えの版。
 */
export function AgentMarkdown({
  source,
  headingBase,
  size,
}: {
  source: string;
  headingBase: HeadingBase;
  size?: ProseSize;
}) {
  return (
    <div className={proseClassName(size)}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS_FOR_AGENT}
        rehypePlugins={REHYPE_PLUGINS[headingBase]}
        urlTransform={dropUrl}
        disallowedElements={DISALLOWED_ELEMENTS}
        unwrapDisallowed
        components={SHARED_COMPONENTS}
      >
        {source}
      </Markdown>
    </div>
  );
}
