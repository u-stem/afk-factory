// ロゴの図形。大きさ 32 の正方形の中に置く。
// サイドバーのロゴ(logo-mark.tsx)と favicon(accent-favicon.ts)が、同じ値を使う。

/** ノコギリ屋根から地平線へ続く、1本の線。 */
export const LOGO_LINE = "M5 23L10 16.5V23L15 16.5V23L20 16.5V23H27";
export const LOGO_LINE_WIDTH = 2.4;

/** 線の上の月。アクセント色で塗る。 */
export const LOGO_MOON = { cx: 21.5, cy: 9.5, r: 3.5 } as const;
