import { z } from "zod";

// 表示の順は macOS のアクセントカラーと同じにする。
// index.html のインラインスクリプトと globals.css の色の規則も、この一覧と揃える。
// 揃っていることは accent.medium.test.ts と globals.medium.test.ts が確かめる。
export const ACCENT_IDS = [
  "blue",
  "purple",
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "graphite",
] as const;

export type AccentId = (typeof ACCENT_IDS)[number];

/** 色を選んでいないときの色。属性のない `:root` の値も、この色にしている。 */
export const DEFAULT_ACCENT: AccentId = "blue";

/** index.html のインラインスクリプトと同じキーにする。 */
export const ACCENT_STORAGE_KEY = "accent";

/** 設定画面に出す色の名前。macOS の日本語の表記に合わせる。 */
export const ACCENT_LABELS: Readonly<Record<AccentId, string>> = {
  blue: "ブルー",
  purple: "パープル",
  pink: "ピンク",
  red: "レッド",
  orange: "オレンジ",
  yellow: "イエロー",
  green: "グリーン",
  graphite: "グラファイト",
};

const accentSchema = z.enum(ACCENT_IDS).catch(DEFAULT_ACCENT);

/**
 * 保存されたアクセント色の値を解釈する。
 *
 * @param value localStorage や `data-accent` 属性から読んだ値。無ければ null。
 * @returns 解釈できない値と null は、既定の色として扱う。
 */
export function parseAccent(value: string | null): AccentId {
  return accentSchema.parse(value);
}
