/** スマホの幅で、画面のすべてを覆う枠。角も線も持たない。キーボードの裏まで覆い、後ろの画面を見せない。 */
export const FULL_SCREEN = "fixed inset-0 z-50 bg-background outline-none";

/**
 * 画面のすべてを覆う枠の、中身の範囲。キーボードを除いた、見えている範囲に並べる。枠には `visibleRangeStyle` を付ける。
 *
 * 上と左右は、時計とノッチの裏を避ける。下は、キーボードの有無で変わるので、下端の行が避ける。
 */
export const FULL_SCREEN_RANGE =
  "absolute inset-x-0 top-[var(--viewport-top,0px)] h-[var(--viewport-height,100dvh)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]";

/** 書くことだけに使う画面(スマホの幅)の、上の帯、本文、下端の行のクラス。ダイアログと、入力だけの画面で同じにする。 */
export const COMPOSER_PARTS = {
  bar: "flex items-center gap-2 px-4 pt-3 pb-1.5",
  body: "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3 pb-4",
  footer: "pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--keyboard,0px)))]",
};

/** 1枚の紙のように書く窓の、上の帯、見出し、本文のクラス。何を流すかは、渡す中身が決める。 */
export const PAPER_PARTS = {
  bar: "flex min-h-12 items-center gap-2 px-6 pt-3 pb-1",
  // 書く題より目立たせない。
  title: "mr-auto text-note leading-tight font-medium text-muted-foreground",
  body: "flex min-h-0 flex-1 flex-col",
};
