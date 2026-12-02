import { useRouter } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import {
  classifyHref,
  isPlainClick,
  toSafeHref,
} from "@/client/features/work-items/hooks/markdown-links";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";

// 1つの改行も、そのまま改行として出す(GitHub のコメントと同じ)。
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
const REHYPE_PLUGINS = [rehypePhraseBreaks];

// 開いただけで外のサーバーに読みに行くので、画像は出さない。
const DISALLOWED = ["img"];

/**
 * 説明の中のリンク。
 *
 * 外への絶対の URL は、同じタブで開き、`rel` で参照元とウィンドウの参照を渡さない。
 * `/` で始まるパスは、全体を読み込み直さずにルーターで移る(ちらつきを避ける)。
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
              if (!isPlainClick(event)) return;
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
  a: ({ node: _node, ...props }) => <MarkdownLink {...props} />,
  // 表だけを横にスクロールさせ、本文の幅を保つ。
  table: ({ node: _node, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
};

/**
 * 利用者が書いた説明を、Markdown(GFM)として出す。
 *
 * 生の HTML は解釈せず、文字として出す。リンクは `http:`、`https:`、同じオリジンだけを残す。
 * 文字は文節の切れ目でだけ改行する(`code` と `pre` を除く)。
 */
export function MarkdownBody({ source }: { source: string }) {
  return (
    <div className="prose max-w-none text-[15px]/relaxed text-pretty dark:prose-invert prose-neutral [word-break:keep-all] [overflow-wrap:anywhere] prose-headings:tracking-tight prose-a:text-primary-text prose-pre:[word-break:normal] prose-code:[word-break:normal] prose-code:before:content-none prose-code:after:content-none [&_.contains-task-list]:list-none [&_.contains-task-list]:pl-0 [&_.task-list-item]:relative [&_.task-list-item]:ps-7 [&_.task-list-item_input]:absolute [&_.task-list-item_input]:start-1 [&_.task-list-item_input]:top-[0.55em] [&_.task-list-item_input]:m-0">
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
