import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { toSafeHref } from "@/client/features/work-items/hooks/markdown-links";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";

// 1つの改行も、そのまま改行として出す(GitHub のコメントと同じ)。
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
const REHYPE_PLUGINS = [rehypePhraseBreaks];

// 開いただけで外のサーバーに読みに行くので、画像は出さない。
const DISALLOWED = ["img"];

const COMPONENTS: Components = {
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
