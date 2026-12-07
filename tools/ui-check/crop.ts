/**
 * ui-check の画像を、矩形で切り出す。
 *
 * 画像の一部(サイドバーなど)だけを残すときに使う。
 */
import type { MaskSet, Rect } from "./masks";
import type { RgbaImage } from "./png";

const BYTES_PER_PIXEL = 4;

// 2 つの矩形の重なり。重ならなければ undefined。
function intersect(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return undefined;
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * 画像から、矩形の範囲を切り出す。
 *
 * 画像からはみ出した部分は切る。
 *
 * @param image 切り出す元の画像。
 * @param rect 残す範囲。画像の画素の座標で表す。
 * @returns 切り出した画像。大きさは、画像と重なった範囲になる。
 * @throws 範囲が空か、画像と重ならないとき。
 */
export function cropImage(image: RgbaImage, rect: Rect): RgbaImage {
  const area = intersect(rect, {
    x: 0,
    y: 0,
    width: image.width,
    height: image.height,
  });
  if (area === undefined) throw new Error("Crop rect is outside the image");
  const stride = area.width * BYTES_PER_PIXEL;
  const data = new Uint8Array(stride * area.height);
  for (let row = 0; row < area.height; row += 1) {
    const from = ((area.y + row) * image.width + area.x) * BYTES_PER_PIXEL;
    data.set(image.data.subarray(from, from + stride), row * stride);
  }
  return { width: area.width, height: area.height, data };
}

/**
 * 切り出す前の画像の矩形を、切り出した画像の座標にする。
 *
 * 切り出した範囲からはみ出した部分は切り、重ならない矩形は除く。
 *
 * @param masks 切り出す前の画像の矩形。
 * @param crop 切り出した範囲。切り出す前の画像の座標で表す。
 * @returns 切り出した画像の座標の矩形。
 */
export function translateMasks(masks: readonly Rect[], crop: Rect): Rect[] {
  return masks.flatMap((mask) => {
    const area = intersect(mask, crop);
    return area === undefined
      ? []
      : [{ ...area, x: area.x - crop.x, y: area.y - crop.y }];
  });
}

/**
 * 切り出す前の画像の、撮るたびに変わる表示を、切り出した画像のものにする。
 *
 * 切り出した範囲に写らない時刻の形は、書き方ごと除く。写らない文字の書き方は、切り出した画像に関わらないため。
 *
 * @param set 切り出す前の画像の、撮るたびに変わる表示。
 * @param crop 切り出した範囲。切り出す前の画像の座標で表す。
 * @returns 切り出した画像の座標の表示。時刻の形の記録がなければ、ないまま。
 */
export function translateMaskSet(set: MaskSet, crop: Rect): MaskSet {
  const rects = translateMasks(set.rects, crop);
  if (set.clocks === undefined) return { rects };
  const clocks = set.clocks.flatMap((clock) => {
    const shown = translateMasks(clock.rects, crop);
    return shown.length === 0 ? [] : [{ shape: clock.shape, rects: shown }];
  });
  return { rects, clocks };
}
