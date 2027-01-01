import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

import { Phrases } from "@/client/components/phrases";
import {
  ACCENT_FILL,
  REST_FILL,
} from "@/client/features/stats/components/chart-fills";
import { TrendBarShape } from "@/client/features/stats/components/trend-bars";
import { TrendLine } from "@/client/features/stats/components/trend-line";
import { TrendTooltip } from "@/client/features/stats/components/trend-tooltip";
import type { TrendModel } from "@/client/features/stats/lib/stats-chart";
import { cn } from "@/client/lib/utils";

/** グラフの枠の、上端と真ん中の目安の線。底の線より薄くする。グラフの骨組みも使う。 */
export function ChartGuides() {
  return (
    <>
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 border-t border-dashed border-border"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-1/2 border-t border-dashed border-border"
      />
    </>
  );
}

/** グラフの操作を受ける関数。状態は、呼ぶ側(`TrendChart`)が持つ。 */
export type ChartHandlers = {
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onBlur: () => void;
};

/**
 * 区切りごとの推移のグラフ。棒と折れ線の両方に使う。見た目と、画面に出ない表と読み上げの行だけを持つ。選びの状態は、`TrendChart` が持つ。
 *
 * 1つが1つの区切りで、古い順に左から並べる。棒は、下の部分がアクセント色(`model.legend.accent`)、上の部分が残りである。折れ線は、アクセント色の線と点と、淡い塗りである。
 * 縦軸は、上端、真ん中、0 の値を、控えめに出す。軸の列の幅は、棒でも折れ線でも同じにする。タブを替えても、枠の左端が動かないようにするため。
 * 高さは固定する。期間を替えたときに、下の節が動かないようにするため。
 * 選んだ区切りの数は、枠の横の吹き出しで読む(`TrendTooltip`)。吹き出しは読み上げから外し、同じ文を、画面に出ない読み上げの行(`aria-live="polite"`)が伝える。
 * グラフは、Tab の止まり先1つで、左右の矢印キーで区切りを選ぶ。指したときと、押したときも、その区切りの枠を選ぶ。
 * 見た目の部分は読み上げから外し、同じ数を、画面に出ない表で伝える。表は、位置の基準にするため、`figure` を `relative` にし、ブロックの箱で包んで隠す。
 * 数えたものがどの区切りにもない期間は、表を置かず、グラフの代わりに文を出す。選べもしない。凡例は、高さを残して見えなくする。
 * 凡例は、2色の棒だけに出す。折れ線と1色の棒は、見分けるものがないので出さず、高さだけを残す。
 *
 * @param model グラフの形。
 * @param selected 選んでいる区切りの位置。何も選んでいなければ undefined。
 * @param handlers 指す、押す、キー、フォーカスが外れたときの関数。
 */
export function TrendChartView({
  model,
  selected,
  handlers,
}: {
  model: TrendModel;
  selected: number | undefined;
  handlers: ChartHandlers;
}) {
  return (
    <figure className="relative pt-4">
      {/* 選んだ区切りの読み上げの行。画面には出さない。 */}
      <p aria-live="polite" className="sr-only">
        {model.buckets.map((bucket, index) =>
          selected === index ? bucket.spoken : null,
        )}
      </p>
      <div className="grid grid-cols-[3rem_minmax(0,1fr)]">
        {/* 縦軸の上端、真ん中、0 は、枠の線に、文字の中央を合わせる。 */}
        {/* 文字は、左端を節の見出しの左端に合わせる。枠は、この列の右から始まる。 */}
        {/* 文字は枠の外に置くので、列の幅は固定にし、「$1,000」と「2.5時間」の長さまで収める。 */}
        <div
          aria-hidden="true"
          className="relative h-40 text-xs leading-none text-muted-foreground tabular-nums"
        >
          <span className="absolute top-0 left-0 -translate-y-1/2">
            {model.axis.labels.top}
          </span>
          <span className="absolute top-1/2 left-0 -translate-y-1/2">
            {model.axis.labels.middle}
          </span>
          <span className="absolute bottom-0 left-0 translate-y-1/2">
            {model.axis.labels.zero}
          </span>
        </div>
        <div className="relative h-40 border-b border-border">
          <ChartGuides />
          <div
            className={cn(
              "absolute inset-0 flex items-end rounded-sm outline-none",
              !model.empty && "focus-visible:ring-2 focus-visible:ring-ring/50",
            )}
            {...(model.empty
              ? { "aria-hidden": true }
              : {
                  role: "group",
                  tabIndex: 0,
                  "aria-label": `${model.form === "bars" ? "棒グラフ" : "折れ線グラフ"}。左右の矢印キーで区切りを選べます。`,
                  ...handlers,
                })}
          >
            {model.buckets.map((bucket, index) => (
              <div
                key={bucket.since}
                data-slot-since={bucket.since}
                className={cn(
                  "flex h-full min-w-0 flex-1 items-end justify-center rounded-sm",
                  // 棒は、選んだ区切りの枠に地を敷く。折れ線は、縦線と大きな点で示す。
                  model.form === "bars" &&
                    selected === index &&
                    "bg-muted-foreground/10",
                )}
              >
                {model.form === "bars" && (
                  <TrendBarShape bar={model.bars[index]} />
                )}
              </div>
            ))}
          </div>
          {model.form === "line" && (
            <TrendLine model={model} selected={selected} />
          )}
          {model.empty && (
            <p className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted-foreground">
              {/* 真ん中の破線が文字を横切らないよう、文字には地を敷く。 */}
              <span className="bg-background px-2 text-balance">
                <Phrases text={model.texts.empty} />
              </span>
            </p>
          )}
          {model.buckets.map((bucket, index) =>
            selected === index ? (
              <TrendTooltip
                key={bucket.since}
                bucket={bucket}
                index={index}
                count={model.buckets.length}
              />
            ) : null,
          )}
        </div>
        <div aria-hidden="true" />
        {model.dayLabels === undefined ? (
          <div
            aria-hidden="true"
            className="mt-2 flex justify-between text-xs text-muted-foreground tabular-nums"
          >
            <span>{model.startLabel}</span>
            <span>{model.endLabel}</span>
          </div>
        ) : (
          // 区切りの枠と同じ幅で並べ、日の目印を、枠の真下に置く。
          <div
            aria-hidden="true"
            className="mt-2 flex text-xs text-muted-foreground tabular-nums"
          >
            {model.dayLabels.map((label, index) => (
              <span
                key={`${index}-${label}`}
                className="min-w-0 flex-1 text-center whitespace-nowrap"
              >
                {label}
              </span>
            ))}
          </div>
        )}
      </div>
      <ul
        aria-hidden="true"
        className={cn(
          "mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-note text-muted-foreground",
          (model.empty || model.form === "line" || !model.legend) &&
            "invisible",
        )}
      >
        {model.form === "bars" && model.legend !== undefined ? (
          <>
            <li className="flex items-center gap-2">
              <span className={cn("size-2.5 rounded-[3px]", ACCENT_FILL)} />
              {model.legend.accent}
            </li>
            <li className="flex items-center gap-2">
              <span className={cn("size-2.5 rounded-[3px]", REST_FILL)} />
              {model.legend.rest}
            </li>
          </>
        ) : (
          // 折れ線と、1色の棒は、凡例を出さない。2色の棒のときと同じ高さを残すため、空白の1行を置く。
          <li>{"\u00a0"}</li>
        )}
      </ul>
      {!model.empty && (
        // 表は、表示が table なので、sr-only の 1px の大きさを守らない。ブロックの箱で包み、そこで隠す。
        <div className="sr-only">
          <table>
            <caption>{model.texts.caption}</caption>
            <thead>
              <tr>
                <th scope="col">期間</th>
                {model.texts.headers.map((header) => (
                  <th key={header} scope="col">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {model.buckets.map((bucket) => (
                <tr key={bucket.since}>
                  <th scope="row">{bucket.label}</th>
                  {bucket.cells.map((cell, index) => (
                    <td key={`${index}-${cell}`}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}
