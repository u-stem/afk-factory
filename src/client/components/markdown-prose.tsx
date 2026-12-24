import { CheckIcon } from "lucide-react";
import type { Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { DiagramSlot } from "@/client/components/diagram-slot";
import { diagramSourceOf } from "@/client/lib/diagram-source";
import { watchTableOverflow } from "@/client/lib/table-overflow";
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
  // 表は、中身の幅で止める(`w-max`)。列の少ない表が、広い画面で横いっぱいに伸びて、表計算の画面のように見えるのを防ぐ。
  // 箱より広い表は、列を詰めて収めず、外側の div の中で横にスクロールする。詰めると、行が縦に伸びて、長いパスは途中で割れる。
  // 長い文のセルだけは、幅の上限(36em と画面の幅の8割の小さいほう)で折り返す。1つの列が、表を何画面分も広げないため。
  // 36em は、ふつうの1文(60字ほど)が2行に収まる幅である。1つの長いセルで行が何行にも伸びると、折り返した列が画面の外にあるとき、行の下に説明のない空白が残る。
  // 画面の幅の8割は、スマホで、1列の表が、箱の幅に収まるようにするため。
  // 数字は、桁のそろう幅(`tabular-nums`)にする。列の右そろえ(`:--:`、`--:`)は、GFM の指定のまま、react-markdown が行に付ける。
  "prose-table:w-max prose-table:tabular-nums [&_:is(th,td)]:max-w-[min(36em,80vw)]",
  // セルの中のコード(パス、関数名)は、折り返さない。ハイフンやスラッシュの後で折れると、1つのパスが何行にもなり、行が伸びる。
  // 折らずに、表の箱の中で横にスクロールさせる。
  "[&_:is(th,td)_code]:whitespace-nowrap",
  // 列の間は、本文の字の幅で2文字分ほど空ける。prose の既定(約1文字分)は、列が詰まって見える。端の列の余白は、prose のまま 0 にして、本文の左右にそろえる。
  "[&_:is(th,td):not(:last-child)]:pe-[1.5em]",
  // 本文の `overflow-wrap: anywhere` は、セルでは使わない。使うと、列が1文字幅まで縮み、長いパスが文字ごとに割れる。
  // 日本語の文節の切れ目は、本文と同じく、文節の切れ目の改行(`rehypePhraseBreaks`)が残す。
  "[&_:is(th,td)]:[overflow-wrap:normal]",
  // セルでは、最後の行の整え(`text-pretty`)をしない。本文の `text-pretty` を、ふつうの折り返しに戻す。
  // 整えたままだと、6列17行の、短い日本語の文のセルが並ぶ表で、Chrome のタブが落ちたため(Playwright の Chromium 160 で、幅 1280 と 1920 で再現した。幅 390 では落ちなかった)。
  // 確かめたこと: セルの整えだけを外すと落ちない。ほかに、表の `w-max`、セルの幅の上限、文節の切れ目(`<wbr>`)、`keep-all` のどれか1つを外しても、落ちなかった。
  // 推測(確かめていない): Chrome の中で、整えと、これらの折り返しの決まりが重なって、落ちる。
  // 失うもの: 幅の上限で2行以上に折れる長いセルでは、最後の行が整わず、短い語が1つだけ残ることがある。タブが落ちるのを避けるため、受け入れる。
  // 見直す時期: Chrome で、同じ表を `text-pretty` のまま開いても落ちなくなったとき
  // 確認方法: この行を外し、`bun preview` を開いて、`/items/:investigation-long/result` を広い幅で見る
  "[&_:is(th,td)]:text-wrap",
  // 入れ子の一覧は、外側の項目の間隔に任せる。項目の中の段落は、項目どうしと同じ間隔にする。
  "prose-li:my-[.25em] [&_:is(ul,ol)_:is(ul,ol)]:my-0 [&_li>p]:my-[.25em]",
  // 先頭の余白と末尾の余白は、外側の枠の余白に任せる。prose の既定にも同じ決まりがあるが、上の余白に負けるので、ここで詰め直す。
  "[&>:first-child]:mt-0 [&>:last-child]:mb-0",
];

// 本文の文字の大きさと、行の折り返し方。
// `item` は、報告の箇条書きの1項目に使う。本文と同じ大きさで、最後の行の整え(`text-pretty`)をしない。
// 整えた行の字が、次の行に重なって見えたのは、macOS の WebKit だけである。
// このプロジェクトが使う Chrome では、重なるかを確かめていない。
// 短い文では整えても効かないので、整えなくても、Chrome の見た目は変わらない。
// 見直す時期: Chrome で確かめて、重ならないと分かったとき
// 確認方法: `item` に `text-pretty` を足し、`bun preview` を Chrome で開いて、`/items/:id/result` の「確かめていないこと」の項目を見る
// クラスは、Tailwind が文字列として拾うので、組み立てずに全部を書く。
const SIZES = {
  body: "text-pretty text-[15px]/relaxed",
  item: "text-[15px]/relaxed",
  // 入力待ちのカードの本文(13px)と同じ大きさ。カードの中の、小さな字の文(依頼の答え、レビューの指摘)に使う。
  card: "text-pretty text-[13px]/relaxed",
  // アシスタントの答え。幅 400px の枠に合わせて、本文より小さくする。
  chat: "text-pretty text-sm/relaxed",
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

// 説明の `##` と `###` の見出し(`SPACING`)と同じ、大きさ、太さ、前後の余白。
// 報告の章と節の見出しは、Markdown の外に置くので、同じ値をここから渡す。
// 値は、`SPACING` の見出しの行と同じにする。片方を変えたら、もう片方も変える(`markdown-prose.small.test.ts` が確かめる)。
// 大きさの em は、見出しを置く箱の本文の大きさ(15px)に対する比である。置く箱に `text-[15px]` を付ける。
const HEADING_CLASSES = {
  2: "text-[1.25em] font-semibold tracking-tight leading-snug mt-[1.5em] mb-[.5em]",
  3: "text-[1.125em] font-semibold tracking-tight leading-snug mt-[1.5em] mb-[.5em]",
} as const;

/**
 * Markdown の外に置く見出しに付ける class。説明の `##`(2)と `###`(3)と同じ字組みになる。
 *
 * 大きさは em なので、見出しを置く箱に、本文の大きさ(`text-[15px]`)を付ける。
 *
 * @param level 見出しの段。
 */
export function proseHeadingClassName(level: 2 | 3): string {
  return HEADING_CLASSES[level];
}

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
 * 説明とエージェントの文に共通の、表と図とチェックリストの描き方。リンクは持たない。
 * リンクの描き方は、呼ぶ側が決める。
 */
export const SHARED_COMPONENTS: Components = {
  // 表だけを横にスクロールさせ、本文の幅を保つ。
  // 横にあふれている間だけ、箱に領域の役割と名前「表」と、キーボードの止まり先(`tabindex="0"`)を付ける(`watchTableOverflow`)。
  // あふれない表は、読み上げの領域も、止まり先も増やさない。Chrome 以外でも、あふれた表を、キーボードで横に動かせる。
  // 続きがある側の縁には、影が出る(`scroll-shadow-x`)。縁で列が切れても、続きがあることが見えるようにするため。
  table: ({ node: _node, ...props }) => (
    <div
      ref={watchTableOverflow}
      className="my-[.75em] scroll-shadow-x overflow-x-auto"
    >
      <table {...props} />
    </div>
  ),
  // `mermaid` の囲みコードは、図にする。描けなければ、書かれた文字のまま、ほかの囲みコードと同じに出す。
  pre: ({ node, ...props }) => {
    const code = <pre {...props} />;
    const source = diagramSourceOf(node);
    return source === undefined ? (
      code
    ) : (
      <DiagramSlot source={source} fallback={code} />
    );
  },
  // 説明の中の input は、GFM のチェックリストの印だけである(生の HTML は解釈しない)。
  input: ({ checked }) => <TaskMark checked={checked === true} />,
};
