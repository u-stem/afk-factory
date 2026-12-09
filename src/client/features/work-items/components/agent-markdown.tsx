import Markdown from "react-markdown";

import {
  DISALLOWED,
  proseClassName,
  type ProseSize,
  REMARK_PLUGINS,
  SHARED_COMPONENTS,
} from "@/client/features/work-items/components/markdown-prose";
import { rehypeAgentText } from "@/client/lib/agent-text";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";
import { rehypeSyntaxHighlight } from "@/client/lib/syntax-highlight";

// リンクを文字に替える変換を、最初に置く。文節の切れ目は、替えた後の文字に入れる。
const REHYPE_PLUGINS = [
  rehypeAgentText,
  rehypePhraseBreaks,
  rehypeSyntaxHighlight,
];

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
 * 見出しは3段下げる。根拠の題より目立たないようにするため。
 * 囲みコードの色分けと、文節の切れ目の改行は、説明と同じである。
 *
 * @param source Markdown の文。
 * @param size 文字の大きさ。省くと説明と同じ大きさで、`lead` は結論に使う少し大きい版、`item` は箇条書きの1項目に使う版。
 */
export function AgentMarkdown({
  source,
  size,
}: {
  source: string;
  size?: ProseSize;
}) {
  return (
    <div className={proseClassName(size)}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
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
