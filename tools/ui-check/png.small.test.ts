import { describe, expect, test } from "bun:test";
import { crc32, deflateSync } from "node:zlib";

import { decodePng, encodePng, type RgbaImage } from "./png";

const IMAGE: RgbaImage = {
  width: 2,
  height: 2,
  data: Uint8Array.of(
    10,
    20,
    30,
    255,
    40,
    50,
    60,
    255,
    70,
    80,
    90,
    255,
    100,
    110,
    120,
    128,
  ),
};

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

type Header = { depth: number; color: number; interlace: number };
const RGBA: Header = { depth: 8, color: 6, interlace: 0 };

// 試験用に、チャンクを組み立てる。
function chunk(type: string, body: Uint8Array): Uint8Array {
  const name = new TextEncoder().encode(type);
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, body.length);
  head.set(name, 4);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(Buffer.concat([name, body])));
  return Buffer.concat([head, body, crc]);
}

// 試験用に、IHDR の値と、圧縮した画素の塊から PNG を組み立てる。
function pngOf(header: Header, idat: readonly Uint8Array[]): Uint8Array {
  const body = new Uint8Array(13);
  const view = new DataView(body.buffer);
  view.setUint32(0, IMAGE.width);
  view.setUint32(4, IMAGE.height);
  body[8] = header.depth;
  body[9] = header.color;
  body[12] = header.interlace;
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", body),
    ...idat.map((part) => chunk("IDAT", part)),
    chunk("IEND", new Uint8Array()),
  ]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// 試験用に、すべての行を同じ種類のフィルターに掛けた、圧縮前の画素の並びを作る。
function filtered(image: RgbaImage, filter: number): Uint8Array {
  const stride = image.width * 4;
  const raw = new Uint8Array((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    raw[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i += 1) {
      const at = y * stride + i;
      const x = image.data[at] ?? 0;
      const a = i >= 4 ? (image.data[at - 4] ?? 0) : 0;
      const b = y > 0 ? (image.data[at - stride] ?? 0) : 0;
      const c = i >= 4 && y > 0 ? (image.data[at - stride - 4] ?? 0) : 0;
      const predicted = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter] ?? 0;
      raw[y * (stride + 1) + 1 + i] = (x - predicted) & 255;
    }
  }
  return raw;
}

describe("decodePng", () => {
  test.each([0, 1, 2, 3, 4])("undoes filter type %d", (filter) => {
    const png = pngOf(RGBA, [deflateSync(filtered(IMAGE, filter))]);

    expect(decodePng(png)).toEqual(IMAGE);
  });

  test("predicts from the upper-left byte when it is the closest", () => {
    // 2 行目の 2 画素目の R は、左 10、上 200、左上 100。
    // p = 10 + 200 - 100 = 110 で、左との差 100、上との差 90、左上との差 10 なので、左上を選ぶ。
    // 1 行目は無変換、2 行目は Paeth。2 画素目の R は、100 + 50 = 150 になる。
    const row0 = Uint8Array.of(0, 100, 0, 0, 255, 200, 0, 0, 255);
    const row1 = Uint8Array.of(4, 166, 0, 0, 0, 50, 0, 0, 0);
    const raw = Buffer.concat([row0, row1]);
    const png = pngOf(RGBA, [deflateSync(raw)]);

    expect(Array.from(decodePng(png).data.subarray(12, 16))).toEqual([
      150, 0, 0, 255,
    ]);
  });

  test("joins image data split across IDAT chunks", () => {
    const compressed = deflateSync(filtered(IMAGE, 0));
    const png = pngOf(RGBA, [
      compressed.subarray(0, 5),
      compressed.subarray(5),
    ]);

    expect(decodePng(png)).toEqual(IMAGE);
  });

  test.each<[string, Uint8Array, string]>([
    ["bytes without the signature", Uint8Array.of(1, 2, 3), "Not a PNG"],
    [
      "a 16-bit image",
      pngOf({ ...RGBA, depth: 16 }, [deflateSync(filtered(IMAGE, 0))]),
      "Unsupported PNG: bit depth 16, color type 6, interlace 0",
    ],
    [
      "an RGB image",
      pngOf({ ...RGBA, color: 2 }, [deflateSync(filtered(IMAGE, 0))]),
      "Unsupported PNG: bit depth 8, color type 2, interlace 0",
    ],
    [
      "an interlaced image",
      pngOf({ ...RGBA, interlace: 1 }, [deflateSync(filtered(IMAGE, 0))]),
      "Unsupported PNG: bit depth 8, color type 6, interlace 1",
    ],
    [
      "a file cut in the middle",
      pngOf(RGBA, [deflateSync(filtered(IMAGE, 0))]).subarray(0, 40),
      "Truncated PNG",
    ],
    [
      "a file without IHDR",
      Buffer.concat([SIGNATURE, chunk("IEND", new Uint8Array())]),
      "PNG has no IHDR",
    ],
    ["a file without IDAT", pngOf(RGBA, []), "PNG has no IDAT"],
    [
      "image data shorter than the size",
      pngOf(RGBA, [deflateSync(filtered(IMAGE, 0).subarray(0, 9))]),
      "PNG data does not match its size",
    ],
    [
      "an unknown filter type",
      pngOf(RGBA, [deflateSync(filtered(IMAGE, 5))]),
      "Unknown PNG filter type 5",
    ],
  ])("rejects %s", (_name, png, message) => {
    expect(() => decodePng(png)).toThrow(message);
  });
});

describe("encodePng", () => {
  test("writes an image that reads back the same", () => {
    expect(decodePng(encodePng(IMAGE))).toEqual(IMAGE);
  });
});
