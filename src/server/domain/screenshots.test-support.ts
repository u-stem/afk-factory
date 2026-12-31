/**
 * PNG の、先頭と終わりだけを持つ見本を作る。間は 0 で埋める。描ける画像ではない。
 *
 * @param width 幅(ピクセル)。
 * @param height 高さ(ピクセル)。
 * @param bytes 全体の大きさ。省くと、いちばん小さい大きさ。
 */
export function pngOf(
  width: number,
  height: number,
  bytes = 45,
): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(bytes);
  const ascii = (text: string) => Array.from(text, (one) => one.charCodeAt(0));
  data.set([0x89, ...ascii("PNG\r\n"), 0x1a, 0x0a, 0, 0, 0, 13]);
  data.set(ascii("IHDR"), 12);
  const view = new DataView(data.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  data.set([...ascii("IEND"), 0xae, 0x42, 0x60, 0x82], bytes - 8);
  return data;
}
