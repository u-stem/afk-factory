import { z } from "zod";

// 最初のテーマは、描画前に index.html のインラインスクリプトが適用する。

export type Theme = "light" | "dark";

/** 利用者が選ぶテーマ。`system` は OS の設定に従う。 */
export type ThemePreference = Theme | "system";

const themePreferenceSchema = z
  .enum(["light", "dark", "system"])
  .catch("system");

/**
 * 保存されたテーマの値を解釈する。
 *
 * @param value localStorage から読んだ値。保存が無ければ null。
 * @returns 解釈できない値と null は `system` として扱う。index.html のインラインスクリプトも同じ扱いをする。
 */
export function parseThemePreference(value: string | null): ThemePreference {
  return themePreferenceSchema.parse(value);
}

/**
 * 画面に当てるテーマを決める。
 *
 * @param preference 利用者が選んだテーマ。
 * @param systemIsDark OS がダークモードなら true。
 * @returns `system` なら OS の設定に従ったテーマ。それ以外は選ばれたテーマ。
 */
export function resolveTheme(
  preference: ThemePreference,
  systemIsDark: boolean,
): Theme {
  if (preference !== "system") return preference;
  return systemIsDark ? "dark" : "light";
}

/**
 * ブラウザの枠(theme-color)の色。サイドバーの地の色に合わせる。
 *
 * index.html の meta とインラインスクリプトも同じ値にする。揃っていることは theme.medium.test.ts が確かめる。
 */
export const THEME_COLORS: Readonly<Record<Theme, string>> = {
  light: "#fafafa",
  dark: "#171717",
};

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
