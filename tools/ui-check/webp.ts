/**
 * 残す画像の、可逆の WebP の読み書き。
 *
 * 画素を変えずに小さくでき、撮り直した画像と画素で比べられるので、可逆の WebP にする。
 * 比べる処理が使う画素の形は PNG の読み書き(`png.ts`)に揃え、WebP とは `Bun.Image` を通して PNG でやり取りする。
 */
import { decodePng, encodePng, type RgbaImage } from "./png";

/**
 * 画素を、可逆の WebP に書く。
 *
 * @param image 書く画素。
 * @returns WebP のファイルの中身。
 */
export async function encodeWebp(image: RgbaImage): Promise<Uint8Array> {
  return new Bun.Image(encodePng(image)).webp({ lossless: true }).bytes();
}

/**
 * WebP を、RGBA の画素に読む。
 *
 * @param bytes WebP のファイルの中身。
 * @returns 読んだ画素。
 * @throws WebP として読めないとき。
 */
export async function decodeWebp(bytes: Uint8Array): Promise<RgbaImage> {
  return decodePng(await new Bun.Image(bytes).png().bytes());
}
