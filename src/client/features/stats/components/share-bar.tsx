import {
  ACCENT_FILL,
  REST_FILL,
} from "@/client/features/stats/components/chart-fills";
import type { ShareBar } from "@/client/features/stats/lib/share-bar";
import { cn } from "@/client/lib/utils";

/**
 * 内訳の棒。分母に対する、行の割合を、細い溝の中の塗りの長さで見せる。
 *
 * 溝が全体を表す。数字も文字も足さず、行の文字は、棒のない行と同じにする。
 * 棒は飾りなので、読み上げには伝えない。動きは付けない。
 * 分母がない行は、溝を見えなくして、高さだけを残す。行の高さが、数字によって変わらないようにするため。
 * `span` で描くので、`dl` の行の中にも置ける。置く位置は、置く側が `className` で決める。
 *
 * @param props.bar 棒の形。なければ何も描かない。
 * @param props.tone 塗りの色。ふつうの行はアクセント色、控えめに出す行(モデル名なし、そのほか)は灰色にする。
 * @param props.className 置く位置を決めるクラス。
 */
export function ShareBarTrack({
  bar,
  tone,
  className,
}: {
  bar: ShareBar | undefined;
  tone: "accent" | "rest";
  className?: string;
}) {
  if (bar === undefined) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block h-1 overflow-hidden rounded-full bg-muted",
        !bar.hasTotal && "invisible",
        className,
      )}
    >
      {bar.percent > 0 && (
        <span
          className={cn(
            "block h-full min-w-[2px] rounded-full",
            tone === "accent" ? ACCENT_FILL : REST_FILL,
          )}
          style={{ width: `${bar.percent}%` }}
        />
      )}
    </span>
  );
}
