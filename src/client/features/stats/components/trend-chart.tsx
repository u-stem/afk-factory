import type { ChartModel } from "@/client/features/stats/lib/stats-chart";

/** 棒グラフの、終わった PR がない期間の文。 */
export const TREND_EMPTY_TEXT = "この期間に終わった PR はありません。";

/** 凡例の、下の部分の名前。 */
const UNTOUCHED_LEGEND = "人の手を入れずにマージ";

/** 凡例の、上の部分の名前。 */
const OTHERS_LEGEND = "そのほかの終わった PR";

// 棒の2つの色。下の部分はアクセント色の塗り、上の部分は控えめな灰色にする。
const UNTOUCHED_FILL = "bg-primary";
const OTHERS_FILL = "bg-muted-foreground/30 dark:bg-muted-foreground/40";

/**
 * 区切りごとの、終わった PR の棒グラフ。
 *
 * 1本が1つの区切りで、古い順に左から並べる。棒の高さは終わった PR の数で、下の部分が人の手を入れずにマージした数、上の部分が残りである。
 * 縦軸は、上端の値と 0 だけを控えめに出す。終わった PR のない区切りは、棒を描かない。
 * 高さは固定する。期間を替えたときに、下の節が動かないようにするため。
 * 見た目の部分は読み上げから外し、同じ数を、画面に出ない表で伝える。
 * 終わった PR がない期間は、表を置かず、棒の代わりに文を出す。
 */
export function TrendChart({ model }: { model: ChartModel }) {
  return (
    <figure>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
        {/* 縦軸の上端と 0 は、枠の上端と底の線に、文字の中央を合わせる。 */}
        <div
          aria-hidden="true"
          className="relative h-40 text-xs leading-none text-muted-foreground tabular-nums"
        >
          <span className="absolute top-0 right-0 -translate-y-1/2">
            {model.top}
          </span>
          <span className="absolute right-0 bottom-0 translate-y-1/2">0</span>
        </div>
        <div className="relative h-40 border-b border-border">
          {/* 上端の目安の線。底の線より薄くする。 */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 border-t border-dashed border-border"
          />
          <div aria-hidden="true" className="absolute inset-0 flex items-end">
            {model.bars.map((bar) => (
              <div
                key={bar.since}
                className="flex h-full min-w-0 flex-1 items-end justify-center px-[3px]"
              >
                {bar.ended > 0 && (
                  <div
                    className="flex w-full max-w-9 flex-col-reverse gap-px overflow-hidden rounded-t-[3px] bg-background"
                    style={{
                      height: `${bar.untouchedPercent + bar.othersPercent}%`,
                    }}
                  >
                    <span
                      className={UNTOUCHED_FILL}
                      style={{ flex: `${bar.untouched} 1 0%` }}
                    />
                    <span
                      className={OTHERS_FILL}
                      style={{ flex: `${bar.others} 1 0%` }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
          {model.empty && (
            <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted-foreground">
              {TREND_EMPTY_TEXT}
            </p>
          )}
        </div>
        <div aria-hidden="true" />
        <div
          aria-hidden="true"
          className="mt-2 flex justify-between text-xs text-muted-foreground tabular-nums"
        >
          <span>{model.startLabel}</span>
          <span>{model.endLabel}</span>
        </div>
      </div>
      <ul
        aria-hidden="true"
        className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground"
      >
        <li className="flex items-center gap-2">
          <span className={`size-2.5 rounded-[3px] ${UNTOUCHED_FILL}`} />
          {UNTOUCHED_LEGEND}
        </li>
        <li className="flex items-center gap-2">
          <span className={`size-2.5 rounded-[3px] ${OTHERS_FILL}`} />
          {OTHERS_LEGEND}
        </li>
      </ul>
      {!model.empty && (
        <table className="sr-only">
          <caption>区切りごとに終わった PR の数</caption>
          <thead>
            <tr>
              <th scope="col">期間</th>
              <th scope="col">終わった PR</th>
              <th scope="col">{UNTOUCHED_LEGEND}</th>
            </tr>
          </thead>
          <tbody>
            {model.bars.map((bar) => (
              <tr key={bar.since}>
                <th scope="row">{bar.label}</th>
                <td>{bar.ended}</td>
                <td>{bar.untouched}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}
