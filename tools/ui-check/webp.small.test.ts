import { describe, expect, test } from "bun:test";

import type { RgbaImage } from "./png";
import { decodeWebp, encodeWebp } from "./webp";

// 色が場所ごとに違う不透明の画像。1 画素でもずれれば、読み戻した値が変わる。
function gradient(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = (i * 7) % 256;
    data[i * 4 + 1] = (i * 13) % 256;
    data[i * 4 + 2] = (i >> 3) % 256;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

describe("encodeWebp and decodeWebp", () => {
  test("restore every pixel", async () => {
    const image = gradient(37, 23);

    const restored = await decodeWebp(await encodeWebp(image));

    expect(Buffer.compare(restored.data, image.data)).toBe(0);
  });

  test("restore the size", async () => {
    const restored = await decodeWebp(await encodeWebp(gradient(37, 23)));

    expect([restored.width, restored.height]).toEqual([37, 23]);
  });

  test("write a WebP file", async () => {
    const bytes = await encodeWebp(gradient(8, 8));

    expect(new TextDecoder().decode(bytes.subarray(8, 12))).toBe("WEBP");
  });

  test("reject bytes that are not an image", async () => {
    const outcome = await decodeWebp(Uint8Array.of(1, 2, 3)).then(
      () => "decoded",
      () => "rejected",
    );

    expect(outcome).toBe("rejected");
  });
});
