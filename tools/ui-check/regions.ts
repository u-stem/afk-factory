/**
 * ページの要素の矩形を、画像の画素の座標で測る。
 *
 * 残す画像を、ページの一部(サイドバーなど)に切り出すときの範囲を、撮る直前に決めるために使う。
 * 画素の数を決め打ちにすると、画面の寸法を変えたときに、黙ってずれるため。
 */
import { z } from "zod";

import { type Rect, rectsSchema } from "./masks";

const measuredSchema = z.array(rectsSchema.element.nullable());

/**
 * ページの中で動かし、各セレクタの最初の要素の矩形を、画像の画素の座標で測る。
 *
 * 文字列にしてページに渡すので、外の名前を参照しない。
 * 要素がなければ、その位置に null を入れる。
 */
function measureRegions(selectors: readonly string[]): string {
  const scale = window.devicePixelRatio;
  return JSON.stringify(
    selectors.map((selector) => {
      const element = document.querySelector(selector);
      if (element === null) return null;
      const box = element.getBoundingClientRect();
      // 左と上は切り捨て、右と下は切り上げた端から幅と高さを出す(masks.ts と同じ)。
      const x = Math.floor((box.left + window.scrollX) * scale);
      const y = Math.floor((box.top + window.scrollY) * scale);
      const right = Math.ceil((box.right + window.scrollX) * scale);
      const bottom = Math.ceil((box.bottom + window.scrollY) * scale);
      return { x, y, width: right - x, height: bottom - y };
    }),
  );
}

/**
 * ページで評価すると、各セレクタの要素の矩形の並びの JSON の文字列を返す式を作る。
 *
 * @param selectors 測る要素の CSS セレクタ。
 * @returns ページで評価する式。
 */
export function collectRegions(selectors: readonly string[]): string {
  return `(${measureRegions.toString()})(${JSON.stringify(selectors)})`;
}

/**
 * ページが返した JSON を、セレクタごとの矩形にする。
 *
 * @param json `collectRegions` の式をページで評価した結果。
 * @param selectors 式に渡したセレクタ。
 * @returns セレクタごとの矩形。
 * @throws 形が正しくないとき、または、セレクタに合う要素がなかったとき。
 */
export function parseRegions(
  json: unknown,
  selectors: readonly string[],
): Map<string, Rect> {
  if (typeof json !== "string") throw new Error("Expected the regions as JSON");
  const measured = measuredSchema.parse(JSON.parse(json));
  return new Map(
    selectors.map((selector, index) => {
      const rect = measured[index];
      if (rect === undefined || rect === null) {
        throw new Error(`No element matches ${selector}`);
      }
      return [selector, rect];
    }),
  );
}
