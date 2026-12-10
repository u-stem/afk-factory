import { useRouter } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";

import {
  DISALLOWED,
  proseClassName,
  REMARK_PLUGINS,
  SHARED_COMPONENTS,
} from "@/client/features/work-items/components/markdown-prose";
import {
  classifyHref,
  toSafeHref,
} from "@/client/features/work-items/lib/markdown-links";
import { isPlainClick } from "@/client/lib/click";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";
import { rehypeSyntaxHighlight } from "@/client/lib/syntax-highlight";

// 囲みコードの色分けは、描く前に済ませる(描いた後に色が替わって、ちらつかないようにするため)。
const REHYPE_PLUGINS = [rehypePhraseBreaks, rehypeSyntaxHighlight];

/**
 * 説明の中のリンク。
 *
 * 外への絶対の URL は、同じタブで開き、`rel` で参照元とウィンドウの参照を渡さない。
 * `/` で始まるパスは、全体を読み込み直さずにルーターで移る(ちらつきを避ける)。
 * ただし `/api` の下は、ルーターの画面ではなくサーバーが答えるので、ふつうのリンクにする。
 */
function MarkdownLink({ href, children, ...props }: ComponentProps<"a">) {
  const router = useRouter();
  if (href === undefined) return <a {...props}>{children}</a>;
  const kind = classifyHref(href);
  return (
    <a
      {...props}
      href={href}
      rel={kind === "external" ? "noreferrer noopener" : undefined}
      onClick={
        kind === "internal"
          ? (event) => {
              if (event.defaultPrevented || !isPlainClick(event)) return;
              event.preventDefault();
              router.history.push(href);
            }
          : undefined
      }
    >
      {children}
    </a>
  );
}

const COMPONENTS: Components = {
  ...SHARED_COMPONENTS,
  a: ({ node: _node, ...props }) => <MarkdownLink {...props} />,
};

/**
 * 利用者が書いた説明を、Markdown(GFM)として出す。
 *
 * 生の HTML は解釈せず、文字として出す。リンクは `http:`、`https:`、同じオリジンだけを残す。
 * 文字は文節の切れ目でだけ改行する(`code` と `pre` を除く)。
 * 言語を書いた囲みコードは、一覧にある言語だけ色分けする(`rehypeSyntaxHighlight`)。
 */
export function MarkdownBody({ source }: { source: string }) {
  return (
    <div className={proseClassName()}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={toSafeHref}
        disallowedElements={DISALLOWED}
        components={COMPONENTS}
      >
        {source}
      </Markdown>
    </div>
  );
}
