/** 本文の上に浮かせる、丸い操作の面。下の帯(`BottomBar`)と同じ、少し透ける地にする。大きさは、置く側が決める。 */
export const FLOATING_SURFACE =
  "rounded-full border border-border bg-popover/80 text-foreground shadow-lg backdrop-blur-xl backdrop-saturate-150";

/** スマホの幅で、下の帯の上に浮かせる、文字のあるボタンの形。塗りは、置く側が決める。 */
export const FLOATING_BUTTON =
  "h-[2.875rem] gap-2 rounded-full px-[1.125rem] text-read font-semibold shadow-lg has-[>svg]:px-[1.125rem]";

/** スマホの幅で、上の帯の「戻る」と「…」を載せる、指で押せる大きさ(44px)の丸い面。広い幅では何も変えない。 */
export const ROUND_ON_PHONE =
  "max-md:size-11 max-md:rounded-full max-md:border max-md:border-border max-md:bg-popover/80 max-md:p-0 max-md:text-foreground max-md:shadow-lg max-md:backdrop-blur-xl max-md:backdrop-saturate-150 max-md:has-[>svg]:px-0";
