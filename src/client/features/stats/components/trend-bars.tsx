import type { TrendBar } from "@/client/features/stats/lib/stats-chart";

// 棒の2つの色。下の部分はアクセント色の塗り、上の部分は灰色にする。
// 灰色は、地の色から 3:1 以上で見分けられる濃さにする(docs/ui/principles.md の「スイッチ」の切の溝と同じ基準)。
// ライトは地が白、ダークは地が黒に近いので、重ねる濃さを替える。
export const ACCENT_FILL = "bg-primary";
export const REST_FILL = "bg-muted-foreground/80 dark:bg-muted-foreground/60";

/**
 * 区切り1つの棒。区切りの枠の中に、真ん中に置く。
 *
 * 棒の幅は、枠の 76% で、32px までにする。28本でも細くなりすぎず、7本でも板のようにならない。
 * 下の部分がアクセント色、上の部分が灰色で、数が 0 の部分は描かない。数えたものがない区切りは、棒を描かない。
 * 棒は指す対象にしない。区切りの選びは、枠が受ける。
 *
 * @param bar 棒の形。
 */
export function TrendBarShape({ bar }: { bar: TrendBar | undefined }) {
  if (bar === undefined || bar.total === 0) return null;
  return (
    <div
      className="pointer-events-none flex w-[76%] max-w-8 flex-col-reverse gap-px overflow-hidden rounded-t-[3px] bg-background"
      style={{ height: `${bar.accentPercent + bar.restPercent}%` }}
    >
      {bar.accent > 0 && (
        <span className={ACCENT_FILL} style={{ flex: `${bar.accent} 1 0%` }} />
      )}
      {bar.rest > 0 && (
        <span className={REST_FILL} style={{ flex: `${bar.rest} 1 0%` }} />
      )}
    </div>
  );
}
