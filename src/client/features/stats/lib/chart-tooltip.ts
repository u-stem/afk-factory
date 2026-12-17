/** 吹き出しを、選んだ区切りのどちら側に置くか。 */
export type TooltipPlacement = {
  /** 選んだ区切りの右に置くか、左に置くか。 */
  readonly side: "left" | "right";
  /** 吹き出しが接する縦線の位置。グラフの幅を 100 とする。右に置くなら区切りの右端、左に置くなら区切りの左端である。 */
  readonly edge: number;
  /** 吹き出しが使える幅。グラフの幅を 100 とする。グラフの外へ出さない上限になる。 */
  readonly room: number;
};

// グラフの幅に対する割合を、小数第2位に丸める。CSS の値を短くするため。
function percent(part: number, whole: number): number {
  return Math.round((part / whole) * 10000) / 100;
}

/**
 * 選んだ区切りの吹き出しを置く側と位置を決める。
 *
 * 左半分の区切りは右に、右半分の区切りは左に置く。選んだ区切りに重ならず、グラフからもはみ出さない。
 * 区切りが1つだけのときは、避けられる側がないので、左端から置く。
 * 位置は区切りの数だけで決める。画面の大きさを測らない。
 *
 * @param index 選んだ区切りの位置。0 から。
 * @param count 区切りの数。
 * @returns 置く側と、接する位置と、使える幅。
 */
export function tooltipPlacement(
  index: number,
  count: number,
): TooltipPlacement {
  if (count <= 1) return { side: "right", edge: 0, room: 100 };
  const right = percent(index + 1, count);
  const left = percent(index, count);
  // 区切りの真ん中が、グラフの真ん中より左なら右に置く。ちょうど真ん中なら左に置く。
  return (index + 0.5) / count < 0.5
    ? { side: "right", edge: right, room: percent(count - index - 1, count) }
    : { side: "left", edge: left, room: left };
}

// 吹き出しと、選んだ区切りの縦線との間の空き。
const TOOLTIP_GAP = "6px";

/**
 * 置く側と位置から、吹き出しの置き場所の CSS を作る。
 *
 * 吹き出しの幅は、使える幅(`room`)までにする。長い名前は折り返し、グラフの外へは出ない。
 *
 * @param placement `tooltipPlacement` の答え。
 * @returns `left` か `right` と、`maxWidth`。
 */
export function tooltipStyle(placement: TooltipPlacement): {
  readonly left?: string;
  readonly right?: string;
  readonly maxWidth: string;
} {
  const maxWidth = `calc(${placement.room}% - ${TOOLTIP_GAP})`;
  return placement.side === "right"
    ? { left: `calc(${placement.edge}% + ${TOOLTIP_GAP})`, maxWidth }
    : {
        right: `calc(${percent(100 - placement.edge, 100)}% + ${TOOLTIP_GAP})`,
        maxWidth,
      };
}
