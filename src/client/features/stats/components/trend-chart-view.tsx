import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

import type { ChartModel } from "@/client/features/stats/lib/stats-chart";
import { cn } from "@/client/lib/utils";

/** 棒グラフの、終わった PR がない期間の文。 */
export const TREND_EMPTY_TEXT = "この期間に終わった PR はありません。";

/** 凡例の、下の部分の名前。 */
const UNTOUCHED_LEGEND = "人の手を入れずにマージ";

/** 凡例の、上の部分の名前。 */
const OTHERS_LEGEND = "そのほかの終わった PR";

// 棒の2つの色。下の部分はアクセント色の塗り、上の部分は灰色にする。
// 灰色は、地の色から 3:1 以上で見分けられる濃さにする(docs/ui/principles.md の「スイッチ」の切の溝と同じ基準)。
// ライトは地が白、ダークは地が黒に近いので、重ねる濃さを替える。
const UNTOUCHED_FILL = "bg-primary";
const OTHERS_FILL = "bg-muted-foreground/80 dark:bg-muted-foreground/60";

/** グラフの操作を受ける関数。状態は、呼ぶ側(`TrendChart`)が持つ。 */
export type ChartHandlers = {
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onBlur: () => void;
};

/**
 * 区切りごとの、終わった PR の棒グラフ。見た目と、画面に出ない表だけを持つ。選びの状態は、`TrendChart` が持つ。
 *
 * 1本が1つの区切りで、古い順に左から並べる。棒の高さは終わった PR の数で、下の部分が人の手を入れずにマージした数、上の部分が残りである。数が 0 の部分は描かない。
 * 縦軸は、上端、真ん中、0 の値を、控えめに出す。終わった PR のない区切りは、棒を描かない。
 * 高さは固定する。期間を替えたときに、下の節が動かないようにするため。
 * 棒の上の読み出しの行は、高さを残す。区切りを選んだときに、グラフが動かないようにするため。
 * グラフは、Tab の止まり先1つで、左右の矢印キーで区切りを選ぶ。指したときと、押したときも、その区切りの枠を選ぶ。
 * 見た目の部分は読み上げから外し、同じ数を、画面に出ない表で伝える。表は、位置の基準にするため、`figure` を `relative` にし、ブロックの箱で包んで隠す。
 * 終わった PR がない期間は、表を置かず、棒の代わりに文を出す。選べもしない。凡例は、高さを残して見えなくする。
 *
 * @param model 棒グラフの形。
 * @param selected 選んでいる区切りの位置。何も選んでいなければ undefined。
 * @param handlers 指す、押す、キー、フォーカスが外れたときの関数。
 */
export function TrendChartView({
  model,
  selected,
  handlers,
}: {
  model: ChartModel;
  selected: number | undefined;
  handlers: ChartHandlers;
}) {
  const bar = selected === undefined ? undefined : model.bars[selected];
  return (
    <figure className="relative pt-4">
      {/* 選んだ区切りの読み出し。何も選んでいないときも、高さを残す。狭い幅では2行になる。 */}
      <p
        aria-live="polite"
        className="mb-2 flex min-h-10 flex-wrap content-start items-baseline gap-x-3 text-[13px] @2xl:min-h-5"
      >
        {bar !== undefined && (
          <>
            <span className="font-medium tabular-nums">{bar.label}</span>
            <span className="text-muted-foreground tabular-nums">
              {bar.summary}
            </span>
          </>
        )}
      </p>
      <div className="grid grid-cols-[1.75rem_minmax(0,1fr)]">
        {/* 縦軸の上端、真ん中、0 は、枠の線に、文字の中央を合わせる。 */}
        {/* 文字は、左端を節の見出しの左端に合わせる。枠は、この列の右から始まる。 */}
        {/* 文字は枠の外に置くので、列の幅は固定にし、3桁の数まで収める。 */}
        <div
          aria-hidden="true"
          className="relative h-40 text-xs leading-none text-muted-foreground tabular-nums"
        >
          <span className="absolute top-0 left-0 -translate-y-1/2">
            {model.top}
          </span>
          <span className="absolute top-1/2 left-0 -translate-y-1/2">
            {model.middle}
          </span>
          <span className="absolute bottom-0 left-0 translate-y-1/2">0</span>
        </div>
        <div className="relative h-40 border-b border-border">
          {/* 上端と真ん中の目安の線。底の線より薄くする。 */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 border-t border-dashed border-border"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-1/2 border-t border-dashed border-border"
          />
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
                  "aria-label": "棒グラフ。左右の矢印キーで区切りを選べます。",
                  ...handlers,
                })}
          >
            {model.bars.map((item, index) => (
              <div
                key={item.since}
                data-slot-since={item.since}
                className={cn(
                  "flex h-full min-w-0 flex-1 items-end justify-center rounded-sm",
                  selected === index && "bg-muted-foreground/10",
                )}
              >
                {/* 棒の幅は、区切りの幅の 76% で、32px までにする。28本でも細くなりすぎず、7本でも板のようにならない。 */}
                {item.ended > 0 && (
                  <div
                    className="pointer-events-none flex w-[76%] max-w-8 flex-col-reverse gap-px overflow-hidden rounded-t-[3px] bg-background"
                    style={{
                      height: `${item.untouchedPercent + item.othersPercent}%`,
                    }}
                  >
                    {item.untouched > 0 && (
                      <span
                        className={UNTOUCHED_FILL}
                        style={{ flex: `${item.untouched} 1 0%` }}
                      />
                    )}
                    {item.others > 0 && (
                      <span
                        className={OTHERS_FILL}
                        style={{ flex: `${item.others} 1 0%` }}
                      />
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          {model.empty && (
            <p className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted-foreground">
              {/* 真ん中の破線が文字を横切らないよう、文字には地を敷く。 */}
              <span className="bg-background px-2">{TREND_EMPTY_TEXT}</span>
            </p>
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
          // 区切りの枠と同じ幅で並べ、日の目印を、棒の真下に置く。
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
          "mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground",
          model.empty && "invisible",
        )}
      >
        <li className="flex items-center gap-2">
          <span className={cn("size-2.5 rounded-[3px]", UNTOUCHED_FILL)} />
          {UNTOUCHED_LEGEND}
        </li>
        <li className="flex items-center gap-2">
          <span className={cn("size-2.5 rounded-[3px]", OTHERS_FILL)} />
          {OTHERS_LEGEND}
        </li>
      </ul>
      {!model.empty && (
        // 表は、表示が table なので、sr-only の 1px の大きさを守らない。ブロックの箱で包み、そこで隠す。
        <div className="sr-only">
          <table>
            <caption>区切りごとに終わった PR の数</caption>
            <thead>
              <tr>
                <th scope="col">期間</th>
                <th scope="col">終わった PR</th>
                <th scope="col">{UNTOUCHED_LEGEND}</th>
              </tr>
            </thead>
            <tbody>
              {model.bars.map((item) => (
                <tr key={item.since}>
                  <th scope="row">{item.label}</th>
                  <td>{item.ended}</td>
                  <td>{item.untouched}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}
