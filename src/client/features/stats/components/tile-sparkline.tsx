import type { Sparkline } from "@/client/features/stats/lib/line-shape";
import { cn } from "@/client/lib/utils";

/**
 * 大きな数字の下の、小さな推移。棒の数は棒で、折れ線の数は線で描く。
 *
 * 棒は、数が 0 でない区切りに、2px 以上の高さを付ける。棒の高さは、グラフの棒の高さと同じ数(分母)で決める。
 * 折れ線は、値のある区切りごとに点を置き、隣り合う区切りの間に線を引く。値のない区切りをまたいでは結ばない。
 * 高さは固定し、描くものがなくても残す。数字によって枠の高さが変わらないようにするため。
 * 選んでいない数字は控えめな灰色、選んでいる数字はアクセント色で描く。
 * 飾りなので、読み上げから外す。
 *
 * @param sparkline 小さな推移。描くものがなければ undefined。
 * @param selected この数字を選んでいるか。
 */
export function TileSparkline({
  sparkline,
  selected,
}: {
  sparkline: Sparkline | undefined;
  selected: boolean;
}) {
  return (
    <span aria-hidden="true" className="relative mt-3 block h-6">
      {sparkline?.form === "bars" && (
        <span className="flex h-full items-end">
          {sparkline.heights.map((height, index) => (
            <span
              key={index}
              className="flex h-full min-w-0 flex-1 items-end justify-center"
            >
              {height > 0 && (
                <span
                  className={cn(
                    "min-h-0.5 w-[60%] rounded-t-[1px]",
                    selected ? "bg-primary" : "bg-muted-foreground/40",
                  )}
                  style={{ height: `${height}%` }}
                />
              )}
            </span>
          ))}
        </span>
      )}
      {sparkline?.form === "line" && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="size-full overflow-visible"
        >
          {sparkline.paths.map((path) => (
            <path
              key={path}
              d={path}
              fill="none"
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className={
                selected ? "stroke-primary" : "stroke-muted-foreground/50"
              }
            />
          ))}
        </svg>
      )}
      {sparkline?.form === "line" &&
        sparkline.dots.map((dot) => (
          // 点は、線を引き伸ばす SVG の外に、HTML で置く。SVG の中の円は、引き伸ばしで楕円に潰れるため。
          <span
            key={`${dot.x}-${dot.y}`}
            className={cn(
              "absolute size-[3px] -translate-1/2 rounded-full",
              selected ? "bg-primary" : "bg-muted-foreground/50",
            )}
            style={{ left: `${dot.x}%`, top: `${dot.y}%` }}
          />
        ))}
    </span>
  );
}
