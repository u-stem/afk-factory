// 最初のテーマは、描画前に index.html のインラインスクリプトが適用する。

export type Theme = "light" | "dark";

/** index.html のインラインスクリプトと同じキーにする。 */
export const THEME_STORAGE_KEY = "theme";

/**
 * 切り替えた後のテーマを返す。
 *
 * @param theme 今のテーマ。
 * @returns もう一方のテーマ。
 */
export function nextTheme(theme: Theme): Theme {
  return theme === "light" ? "dark" : "light";
}

type RevealOrigin = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * 画面全体を覆う円の半径を返す。
 *
 * @param origin 円の中心の座標（x, y）と、画面の幅と高さ。単位は CSS ピクセル。
 * @returns 中心から、いちばん遠い画面の角までの距離。
 */
export function getRevealRadius({ x, y, width, height }: RevealOrigin) {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
}
