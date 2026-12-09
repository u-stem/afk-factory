import { CheckIcon } from "lucide-react";
import type { Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { cn } from "@/client/lib/utils";

// 1つの改行も、そのまま改行として出す(GitHub のコメントと同じ)。
export const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
// 開いただけで外のサーバーに読みに行くので、画像は出さない。
export const DISALLOWED = ["img"];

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

// 本文の文字の大きさと、行の折り返し方。`lead` は、報告の結論に使う、本文より少し大きい版である。
// `item` は、報告の箇条書きの1項目に使う。本文と同じ大きさで、最後の行の整え(`text-pretty`)をしない。
// 整えた行の字が、次の行に重なって見えたのは、ui-check の撮影だけである。
// ui-check の `Bun.WebView` は、backend を指定しないので、macOS では WebKit で描く。重なったのは、その WebKit である。
// このプロジェクトが使う Chrome では、重なるかを確かめていない。重ならないなら、この回避は、ui-check の撮影のためだけにある。
// 短い文では整えても効かないので、整えなくても、Chrome の見た目は変わらない。
// 見直す時期: ui-check が使う WebKit で、整えた行の字が重ならなくなったとき
// 見直す時期: ui-check が Chrome で撮るようになったとき(`Bun.WebView` の `backend: "chrome"`)
// 確認方法: `item` に `text-pretty` を足し、`bun ui-check --path /items/:id/result` で、確かめていないことの項目を見る
// クラスは、Tailwind が文字列として拾うので、組み立てずに全部を書く。
const SIZES = {
  body: "text-pretty text-[15px]/relaxed",
  lead: "text-pretty text-[17px]/relaxed",
  item: "text-[15px]/relaxed",
} as const;

/** 文字の大きさ。 */
export type ProseSize = keyof typeof SIZES;

const COMMON = [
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
 * Markdown の本文に付ける class。説明と、エージェントが書いた文が、同じ字組みになる。
 *
 * @param size 文字の大きさ。省くと本文の大きさ。
 */
export function proseClassName(size: ProseSize = "body"): string {
  return ["prose max-w-none", SIZES[size], COMMON].join(" ");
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

/**
 * 説明とエージェントの文に共通の、表とチェックリストの描き方。リンクは持たない。
 * リンクの描き方は、呼ぶ側が決める。
 */
export const SHARED_COMPONENTS: Components = {
  // 表だけを横にスクロールさせ、本文の幅を保つ。
  table: ({ node: _node, ...props }) => (
    <div className="my-[.75em] overflow-x-auto">
      <table {...props} />
    </div>
  ),
  // 説明の中の input は、GFM のチェックリストの印だけである(生の HTML は解釈しない)。
  input: ({ checked }) => <TaskMark checked={checked === true} />,
};
