// 答えを Markdown として描くときの決まり。部品(`assistant-answer.tsx`)が使う。

import type { ComponentProps } from "react";
import type Markdown from "react-markdown";

import { DISALLOWED, REMARK_PLUGINS } from "@/client/components/markdown-prose";
import { inAppHref } from "@/client/features/assistant/lib/links";
import { remarkLiteralFootnotes } from "@/client/lib/agent-footnotes";
import { rehypeAgentText } from "@/client/lib/agent-text";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";
import { rehypeSyntaxHighlight } from "@/client/lib/syntax-highlight";

/**
 * 答えの `react-markdown` の設定。
 *
 * 押せるのは、画面の中の行き先(`inAppHref`)だけで、ほかの URL は、押せない文字にする。画像は出さず、生の HTML は解釈しない。
 * 見出しは、枠の見出し(h2)の下に収める。
 */
export const ANSWER_MARKDOWN_OPTIONS = {
  remarkPlugins: [...REMARK_PLUGINS, remarkLiteralFootnotes],
  rehypePlugins: [
    [
      rehypeAgentText,
      {
        base: 3,
        keeps: (href: string) => inAppHref(href) !== undefined,
      },
    ],
    rehypePhraseBreaks,
    rehypeSyntaxHighlight,
  ],
  urlTransform: inAppHref,
  disallowedElements: DISALLOWED,
} satisfies Omit<ComponentProps<typeof Markdown>, "children">;
