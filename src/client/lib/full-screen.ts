/** スマホの幅で、画面のすべてを覆う枠。角も線も持たない。キーボードの裏まで覆い、後ろの画面を見せない。 */
export const FULL_SCREEN = "fixed inset-0 z-50 bg-background outline-none";

/**
 * 画面のすべてを覆う枠の、中身の範囲。キーボードを除いた、見えている範囲に並べる。枠には `visibleRangeStyle` を付ける。
 *
 * 上と左右は、時計とノッチの裏を避ける。下は、キーボードの有無で変わるので、下端の行が避ける。
 */
export const FULL_SCREEN_RANGE =
  "absolute inset-x-0 top-[var(--viewport-top,0px)] h-[var(--viewport-height,100dvh)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]";
