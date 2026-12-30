import {
  ACCENT_FILL,
  REST_FILL,
} from "@/client/features/stats/components/chart-fills";
import type { TrendBar } from "@/client/features/stats/lib/stats-chart";
import { cn } from "@/client/lib/utils";

/** 棒の幅と角。幅は、枠の 76% で、32px までにする。28本でも細くなりすぎず、7本でも板のようにならない。グラフの骨組みも使う。 */
export const BAR_SHAPE = "w-[76%] max-w-8 rounded-t-[3px]";

/**
 * 区切り1つの棒。区切りの枠の中に、真ん中に置く。
 *
 * 下の部分がアクセント色、上の部分が灰色で、数が 0 の部分は描かない。数えたものがない区切りは、棒を描かない。
 * 値のある棒は、2px より低くしない。費用は日ごとの差が大きく、低い日の棒が消えるため。
 * 棒は指す対象にしない。区切りの選びは、枠が受ける。
 *
 * @param bar 棒の形。
 */
export function TrendBarShape({ bar }: { bar: TrendBar | undefined }) {
  if (bar === undefined || bar.total === 0) return null;
  // 部分の高さは、棒に対する割合で分ける。値のまま渡すと、1ドルに満たない費用の棒が、下まで塗られない(`flex-grow` の合計が 1 に満たないと、余りが残る)。
  const accent = bar.accent / (bar.accent + bar.rest);
  return (
    <div
      className={cn(
        "pointer-events-none flex min-h-0.5 flex-col-reverse gap-px overflow-hidden bg-background",
        BAR_SHAPE,
      )}
      style={{ height: `${bar.accentPercent + bar.restPercent}%` }}
    >
      {bar.accent > 0 && (
        <span className={ACCENT_FILL} style={{ flex: `${accent} 1 0%` }} />
      )}
      {bar.rest > 0 && (
        <span className={REST_FILL} style={{ flex: `${1 - accent} 1 0%` }} />
      )}
    </div>
  );
}
