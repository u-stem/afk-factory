import { useRouter } from "@tanstack/react-router";
import { CheckIcon } from "lucide-react";
import type { ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import {
  classifyHref,
  toSafeHref,
} from "@/client/features/work-items/lib/markdown-links";
import { isPlainClick } from "@/client/lib/click";
import { rehypePhraseBreaks } from "@/client/lib/phrase-breaks";
import { rehypeSyntaxHighlight } from "@/client/lib/syntax-highlight";
import { cn } from "@/client/lib/utils";

// 1つの改行も、そのまま改行として出す(GitHub のコメントと同じ)。
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
// 囲みコードの色分けは、描く前に済ませる(描いた後に色が替わって、ちらつかないようにするため)。
const REHYPE_PLUGINS = [rehypePhraseBreaks, rehypeSyntaxHighlight];

// 開いただけで外のサーバーに読みに行くので、画像は出さない。
const DISALLOWED = ["img"];

// prose の色を、アプリのトークンに割り当てる。
// トークンはテーマで値が替わるので、`prose-invert` は使わない(ライトもダークも同じ割り当てで足りる)。
// 本文は `--foreground` にする。説明は画面の主な中身で、ほかの画面の文字と同じ濃さで読めるようにするため。
const PROSE_TOKENS = [
  "[--tw-prose-body:var(--foreground)]",
  "[--tw-prose-headings:var(--foreground)]",
  "[--tw-prose-lead:var(--muted-foreground)]",
  "[--tw-prose-bold:var(--foreground)]",
  "[--tw-prose-counters:var(--muted-foreground)]",
  "[--tw-prose-bullets:var(--muted-foreground)]",
  "[--tw-prose-hr:var(--border)]",
  "[--tw-prose-quotes:var(--foreground)]",
  "[--tw-prose-quote-borders:var(--border)]",
  "[--tw-prose-captions:var(--muted-foreground)]",
  "[--tw-prose-kbd:var(--foreground)]",
  "[--tw-prose-code:var(--foreground)]",
  "[--tw-prose-pre-code:var(--foreground)]",
  "[--tw-prose-pre-bg:var(--muted)]",
  "[--tw-prose-th-borders:var(--border)]",
  "[--tw-prose-td-borders:var(--border)]",
];

// 縦の余白と見出しの大きさを、GitHub の issue の本文に近い密度にする。prose の既定は記事向けで、広すぎる。
// 余白は em で、その要素の文字の大きさに比例させる。
const SPACING = [
  // 見出しは、前を広く後ろを狭くして、続く文と一組に見せる。h4 以降は本文と同じ大きさで、太さで区別する。
  "prose-headings:font-semibold prose-h1:text-[1.5em] prose-h2:text-[1.25em] prose-h3:text-[1.125em]",
  "[&_:is(h1,h2,h3,h4,h5,h6)]:mt-[1.5em] [&_:is(h1,h2,h3,h4,h5,h6)]:mb-[.5em] [&_:is(h1,h2,h3,h4,h5,h6)]:leading-snug",
  "prose-p:my-[.75em] prose-ul:my-[.75em] prose-ol:my-[.75em] prose-blockquote:my-[.75em] prose-pre:my-[.75em]",
  "prose-hr:my-[1.5em]",
  // 表の余白は、横にスクロールさせる外側の div(COMPONENTS の `table`)が持つ。
  "prose-table:my-0",
  // 入れ子の一覧は、外側の項目の間隔に任せる。項目の中の段落は、項目どうしと同じ間隔にする。
  "prose-li:my-[.25em] [&_:is(ul,ol)_:is(ul,ol)]:my-0 [&_li>p]:my-[.25em]",
  // 先頭の余白と末尾の余白は、外側の枠の余白に任せる。prose の既定にも同じ決まりがあるが、上の余白に負けるので、ここで詰め直す。
  "[&>:first-child]:mt-0 [&>:last-child]:mb-0",
];

const CLASS_NAME = [
  "prose max-w-none text-[15px]/relaxed text-pretty",
  ...PROSE_TOKENS,
  ...SPACING,
  "[word-break:keep-all] [overflow-wrap:anywhere]",
  "prose-headings:tracking-tight prose-a:text-primary-text",
  "prose-pre:[word-break:normal] prose-code:[word-break:normal]",
  "prose-code:before:content-none prose-code:after:content-none",
  // 文の中のコードは、薄い地の小さな札にする。`pre` の中のコードには、札を付けない。
  "prose-code:rounded-sm prose-code:bg-muted prose-code:px-1.5 prose-code:py-0.5 prose-code:font-normal",
  "[&_pre_code]:rounded-none [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  // 囲みコードの色分け。`hljs-*` の class を、トークンの色に割り当てる(syntax.css)。
  "syntax-colors",
  // チェックリストの印(TaskMark)は、左へ浮かせて、余白(--task-gutter)へ食い込ませる。
  // 折り返した行も本文の左にそろう。ゆるいリスト(項目の間に空行)でも同じ。
  // 浮かせると、印のあとの空白が行頭で消え、1行目の本文の左もそろう。
  "[--task-gutter:1.75rem]",
  "[&_.contains-task-list]:pl-0 [&_.task-list-item]:list-none [&_.task-list-item]:ps-(--task-gutter)",
].join(" ");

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

// チェックリストの印。説明の中では押せないので、入力の部品ではなく、印として描く。
// ブラウザの押せないチェックボックスは、ライトで灰色に塗られ、押せない部品に見えるため。
// 済んだかどうかは、読み上げに文字で伝える。
// 印そのものには role を付けない。意味は sr-only の文字が運ぶため。
// 文字の後ろの読点は、続く項目の文と区切って読ませるためである。
// 縦は、最初の行(1lh)の真ん中に置く。文字の大きさが変わっても、位置を直さなくてよい。
function TaskMark({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        "float-left ms-[calc(var(--task-gutter)*-1)] me-[calc(var(--task-gutter)-1rem)] mt-[calc((1lh-1rem)/2)] grid size-4 place-items-center rounded-[4px] border",
        checked
          ? "border-foreground bg-foreground text-background"
          : "border-muted-foreground/60",
      )}
    >
      {checked && (
        <CheckIcon aria-hidden="true" className="size-3" strokeWidth={3} />
      )}
      <span className="sr-only">{checked ? "済み、" : "未完了、"}</span>
    </span>
  );
}

const COMPONENTS: Components = {
  a: ({ node: _node, ...props }) => <MarkdownLink {...props} />,
  // 表だけを横にスクロールさせ、本文の幅を保つ。
  table: ({ node: _node, ...props }) => (
    <div className="my-[.75em] overflow-x-auto">
      <table {...props} />
    </div>
  ),
  // 説明の中の input は、GFM のチェックリストの印だけである(生の HTML は解釈しない)。
  input: ({ checked }) => <TaskMark checked={checked === true} />,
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
    <div className={CLASS_NAME}>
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
