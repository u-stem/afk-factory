/**
 * ui-check の比較のための、PNG の読み書き。
 *
 * `Bun.Image` は画素の値を返さないので、`node:zlib` で読み書きする。
 * 扱うのは、`Bun.WebView` の撮影と同じ、8 ビット、RGBA、インターレースなしの形だけである。
 */
import { crc32, deflateSync, inflateSync } from "node:zlib";

/**
 * 8 ビットの RGBA の画像。
 *
 * `data` は、上の行から順に、1 画素を R、G、B、A の 4 バイトで並べる。
 */
export type RgbaImage = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
};

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const BYTES_PER_PIXEL = 4;
// チャンクの長さと種類の 8 バイトと、末尾の CRC の 4 バイト。
const CHUNK_HEAD = 8;
const CRC_LENGTH = 4;
// IHDR の値のうち、読める形のもの。
const BIT_DEPTH = 8;
const COLOR_TYPE_RGBA = 6;
const NO_INTERLACE = 0;

const ascii = new TextDecoder("ascii");

/**
 * PNG を、RGBA の画素に読む。
 *
 * CRC は確かめない。読むのは、ui-check が自分で撮って書いたファイルだけのため。
 *
 * @param bytes PNG のファイルの中身。
 * @returns 読んだ画素。
 * @throws 8 ビット、RGBA、インターレースなし以外の形のときと、ファイルが壊れているとき。
 */
export function decodePng(bytes: Uint8Array): RgbaImage {
  if (!SIGNATURE.every((byte, i) => bytes[i] === byte)) {
    throw new Error("Not a PNG");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size: { width: number; height: number } | undefined;
  const parts: Uint8Array[] = [];
  for (let offset = SIGNATURE.length; ;) {
    if (offset + CHUNK_HEAD > bytes.length) throw new Error("Truncated PNG");
    const length = view.getUint32(offset);
    const type = ascii.decode(bytes.subarray(offset + 4, offset + CHUNK_HEAD));
    const start = offset + CHUNK_HEAD;
    const body = bytes.subarray(start, start + length);
    if (body.length !== length) throw new Error("Truncated PNG");
    if (type === "IEND") break;
    if (type === "IHDR") size = readHeader(body);
    if (type === "IDAT") parts.push(body);
    offset = start + length + CRC_LENGTH;
  }
  if (size === undefined) throw new Error("PNG has no IHDR");
  if (parts.length === 0) throw new Error("PNG has no IDAT");
  const raw = inflateSync(Buffer.concat(parts));
  return { ...size, data: unfilter(raw, size.width, size.height) };
}

function readHeader(body: Uint8Array): { width: number; height: number } {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const depth = view.getUint8(8);
  const color = view.getUint8(9);
  const interlace = view.getUint8(12);
  if (
    depth !== BIT_DEPTH ||
    color !== COLOR_TYPE_RGBA ||
    interlace !== NO_INTERLACE
  ) {
    throw new Error(
      `Unsupported PNG: bit depth ${depth}, color type ${color}, interlace ${interlace}`,
    );
  }
  return { width: view.getUint32(0), height: view.getUint32(4) };
}

function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const toLeft = Math.abs(p - left);
  const toUp = Math.abs(p - up);
  const toUpLeft = Math.abs(p - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

// 行ごとのフィルターを外す。フィルターの種類の分岐は、画素ごとではなく行ごとにする。大きな画像で、読む時間の大半を占めるため。
function unfilter(raw: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * BYTES_PER_PIXEL;
  if (raw.length !== (stride + 1) * height) {
    throw new Error("PNG data does not match its size");
  }
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const from = y * (stride + 1) + 1;
    const row = y * stride;
    const above = row - stride;
    const filter = raw[from - 1] ?? 0;
    // Uint8Array に入れると 256 で割った余りになるので、足し算の桁あふれは気にしなくてよい。
    switch (filter) {
      case 0:
        out.set(raw.subarray(from, from + stride), row);
        break;
      case 1:
        for (let i = 0; i < stride; i += 1) {
          const left =
            i >= BYTES_PER_PIXEL ? (out[row + i - BYTES_PER_PIXEL] ?? 0) : 0;
          out[row + i] = (raw[from + i] ?? 0) + left;
        }
        break;
      case 2:
        for (let i = 0; i < stride; i += 1) {
          const up = y > 0 ? (out[above + i] ?? 0) : 0;
          out[row + i] = (raw[from + i] ?? 0) + up;
        }
        break;
      case 3:
        for (let i = 0; i < stride; i += 1) {
          const left =
            i >= BYTES_PER_PIXEL ? (out[row + i - BYTES_PER_PIXEL] ?? 0) : 0;
          const up = y > 0 ? (out[above + i] ?? 0) : 0;
          out[row + i] = (raw[from + i] ?? 0) + ((left + up) >> 1);
        }
        break;
      case 4:
        for (let i = 0; i < stride; i += 1) {
          const left =
            i >= BYTES_PER_PIXEL ? (out[row + i - BYTES_PER_PIXEL] ?? 0) : 0;
          const up = y > 0 ? (out[above + i] ?? 0) : 0;
          const upLeft =
            i >= BYTES_PER_PIXEL && y > 0
              ? (out[above + i - BYTES_PER_PIXEL] ?? 0)
              : 0;
          out[row + i] = (raw[from + i] ?? 0) + paeth(left, up, upLeft);
        }
        break;
      default:
        throw new Error(`Unknown PNG filter type ${filter}`);
    }
  }
  return out;
}

/**
 * RGBA の画素を、PNG に書く。
 *
 * 行のフィルターは使わない。差分の画像を書くだけで、大きさより書く速さを取るため。
 *
 * @param image 書く画素。
 * @returns PNG のファイルの中身。
 */
export function encodePng(image: RgbaImage): Uint8Array {
  const stride = image.width * BYTES_PER_PIXEL;
  const raw = new Uint8Array((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    // 行の先頭の 1 バイトは、フィルターの種類(0)のまま残す。
    raw.set(
      image.data.subarray(y * stride, (y + 1) * stride),
      y * (stride + 1) + 1,
    );
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header[8] = BIT_DEPTH;
  header[9] = COLOR_TYPE_RGBA;
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const name = new TextEncoder().encode(type);
  const head = new Uint8Array(CHUNK_HEAD);
  new DataView(head.buffer).setUint32(0, body.length);
  head.set(name, 4);
  const crc = new Uint8Array(CRC_LENGTH);
  new DataView(crc.buffer).setUint32(0, crc32(Buffer.concat([name, body])));
  return Buffer.concat([head, body, crc]);
}
