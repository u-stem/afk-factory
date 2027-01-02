import { type ReactNode, useId } from "react";

import { Skeleton } from "@/client/components/ui/skeleton";
import { WrappedText } from "@/client/components/wrapped-text";
import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import { waveAt } from "@/client/lib/skeleton-wave";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 見出しを箱の外の上に置く節。箱は、中身(`BoxedRows`、`CompareTableView`)が持つ。
 *
 * 形は、設定の画面の箱の見出しと同じである。節の上の余白は、置く側が決める。
 *
 * @param props.title 見出し。
 * @param props.action 見出しの右に置くもの(リンク、選択)。狭い幅で並べられなければ、見出しの下に回る。見出しの要素の ID を受け取る。
 * @param props.children 箱と、その下の文。
 */
export function BoxedSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: (headingId: string) => ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-note">
        <h2 id={headingId} className="font-semibold text-muted-foreground">
          {title}
        </h2>
        {action?.(headingId)}
      </div>
      {children}
    </section>
  );
}

/** 行を並べる箱。押せる行を並べる箱(`StopReasonRows`)も使う。 */
export const BOX =
  "divide-y divide-border rounded-xl border border-border text-sm";

/**
 * 1行の枠。棒のある行は、文字の下に、棒とその上の空きの分の高さを足す。
 *
 * @param hasBar 棒を引くか。
 */
export function rowClass(hasBar: boolean): string {
  return cn(
    "relative flex items-baseline justify-between gap-4 px-4 pt-3",
    hasBar ? "pb-6" : "pb-3",
  );
}

/** 棒の位置。行の幅いっぱいに、文字の下へ置く。 */
export const BAR_PLACE = "absolute inset-x-4 bottom-3";

// `holdsValueWidth` の行の、値の場所の最小の幅。「記録なし」の4文字が収まる。件数は、4桁(「1234件」)まで収まる。
// 長さを文字の大きさで決めるのは、狭い幅では文字が大きくなり、決まった長さでは足りなくなるため。
// 読み込む間も同じ幅を取る。違うと、名前の折り返しが変わり、数字が出たときに行の高さが変わる。
const HELD_VALUE_WIDTH = "min-w-[4em]";

/**
 * 数字を読み込む間の、名前と値の行の箱。名前と棒の溝はすぐに出し、値の場所だけを、淡い形で示す。
 *
 * 行の高さは `BoxedRows` と同じで、数字が出ても、周りの要素が動かない。
 *
 * @param props.rows 行の名前と、値の幅を取るか(`BoxedRow` と同じ)と、棒を引くか。
 * @param props.x 箱の横の位置(`waveAt`)。
 */
export function BoxedRowsSkeleton({
  rows,
  x,
}: {
  rows: readonly {
    readonly id: string;
    readonly label: string;
    readonly holdsValueWidth?: boolean;
    readonly hasBar: boolean;
  }[];
  x: number;
}) {
  return (
    <div className={BOX}>
      {rows.map(({ id, label, holdsValueWidth, hasBar }) => (
        <div key={id} className={rowClass(hasBar)}>
          <span className="min-w-0 wrap-anywhere text-muted-foreground">
            {label}
          </span>
          <div className="flex h-5 shrink-0 items-center self-center">
            <Skeleton
              className={cn(
                "h-3.5",
                holdsValueWidth === true ? HELD_VALUE_WIDTH : "w-10",
              )}
              style={waveAt(x)}
            />
          </div>
          {hasBar && (
            <ShareBarTrack
              bar={{ percent: 0 }}
              tone="rest"
              className={BAR_PLACE}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * 名前と値の行を並べた箱。棒を持つ行は、文字の下に、行の幅いっぱいの棒を引く。
 * 値の横の小さな文字(`note`)は、桁の違う行でも、値の右端がそろう幅を取る。
 *
 * @param props.rows 行。
 */
export function BoxedRows({ rows }: { rows: readonly BoxedRow[] }) {
  return (
    <dl className={BOX}>
      {rows.map((row) => (
        <div key={row.id} className={rowClass(row.bar !== undefined)}>
          {/* モデルの名前は、空白のない長い語なので、語の途中でも折る。 */}
          <dt className="min-w-0 wrap-anywhere text-muted-foreground">
            {row.label}
            {/* `dl` の中に `div` 以外を置けないので、`dt` の中の `span` で描く。 */}
            <ShareBarTrack
              bar={row.bar}
              tone={row.subdued === true ? "rest" : "accent"}
              className={BAR_PLACE}
            />
          </dt>
          {/* 全角のかっこの字の空きを詰める(`halt`)。ほかの行の値と、右端をそろえるため。 */}
          <dd
            className={cn(
              "shrink-0 text-right font-medium tabular-nums [font-feature-settings:'halt']",
              row.holdsValueWidth === true && HELD_VALUE_WIDTH,
              row.value === METRIC_NONE_TEXT &&
                "font-normal text-muted-foreground",
            )}
          >
            {row.value}
            {row.note !== undefined && (
              <span className="ml-2 inline-block min-w-9 text-xs font-normal text-muted-foreground">
                {row.note}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 箱の下に添える1文。箱の数字だけでは読み違えることを、伝える。 */
export function BoxNote({ text }: { text: string }) {
  return (
    <p className="mt-2 text-note text-pretty text-muted-foreground">
      <WrappedText text={text} />
    </p>
  );
}

/** 並べる行がないときに、箱の中に出す1文。 */
export function BoxedEmpty({ text }: { text: string }) {
  return (
    <p className="rounded-xl border border-border px-4 py-3 text-sm text-pretty text-muted-foreground">
      <WrappedText text={text} />
    </p>
  );
}
