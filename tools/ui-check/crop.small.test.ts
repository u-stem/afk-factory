import { describe, expect, test } from "bun:test";

import { cropImage, translateMasks, translateMaskSet } from "./crop";
import type { RgbaImage } from "./png";

// 画素の R に、行と列から決めた値を入れた画像。切り出した位置を確かめるため。
function numbered(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = y * 10 + x;
      data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

function reds(image: RgbaImage): number[] {
  return Array.from(
    { length: image.width * image.height },
    (_, i) => image.data[i * 4] ?? -1,
  );
}

describe("cropImage", () => {
  test("keeps the pixels inside the rect", () => {
    const cropped = cropImage(numbered(4, 3), {
      x: 1,
      y: 1,
      width: 2,
      height: 2,
    });

    expect(reds(cropped)).toEqual([11, 12, 21, 22]);
  });

  test("returns the size of the rect", () => {
    const cropped = cropImage(numbered(4, 3), {
      x: 1,
      y: 1,
      width: 2,
      height: 2,
    });

    expect([cropped.width, cropped.height]).toEqual([2, 2]);
  });

  test("clips a rect that sticks out of the image", () => {
    const cropped = cropImage(numbered(4, 3), {
      x: -1,
      y: 2,
      width: 3,
      height: 5,
    });

    expect(reds(cropped)).toEqual([20, 21]);
  });

  test("throws when the rect does not overlap the image", () => {
    expect(() =>
      cropImage(numbered(4, 3), { x: 4, y: 0, width: 2, height: 2 }),
    ).toThrow("Crop rect is outside the image");
  });

  test("throws when the rect is empty", () => {
    expect(() =>
      cropImage(numbered(4, 3), { x: 1, y: 1, width: 0, height: 2 }),
    ).toThrow("Crop rect is outside the image");
  });
});

describe("translateMasks", () => {
  const crop = { x: 10, y: 20, width: 100, height: 50 };

  test("moves a rect inside the crop to the crop's origin", () => {
    expect(
      translateMasks([{ x: 15, y: 25, width: 10, height: 5 }], crop),
    ).toEqual([{ x: 5, y: 5, width: 10, height: 5 }]);
  });

  test("clips a rect that sticks out of the crop", () => {
    expect(
      translateMasks([{ x: 100, y: 60, width: 30, height: 30 }], crop),
    ).toEqual([{ x: 90, y: 40, width: 10, height: 10 }]);
  });

  test("drops a rect outside the crop", () => {
    expect(
      translateMasks([{ x: 200, y: 25, width: 10, height: 5 }], crop),
    ).toEqual([]);
  });

  test("drops a rect that only touches the crop's edge", () => {
    expect(
      translateMasks([{ x: 110, y: 25, width: 10, height: 5 }], crop),
    ).toEqual([]);
  });
});

describe("translateMaskSet", () => {
  const crop = { x: 10, y: 20, width: 100, height: 50 };
  const inside = { x: 15, y: 25, width: 10, height: 5 };
  const outside = { x: 200, y: 25, width: 10, height: 5 };

  test("moves the rects into the crop", () => {
    expect(translateMaskSet({ rects: [inside, outside] }, crop)).toEqual({
      rects: [{ x: 5, y: 5, width: 10, height: 5 }],
    });
  });

  test("keeps the clocks that show in the crop, with their shapes", () => {
    const set = { rects: [], clocks: [{ shape: "0:0", rects: [inside] }] };

    expect(translateMaskSet(set, crop)).toEqual({
      rects: [],
      clocks: [{ shape: "0:0", rects: [{ x: 5, y: 5, width: 10, height: 5 }] }],
    });
  });

  test("drops the clocks that do not show in the crop", () => {
    const set = { rects: [], clocks: [{ shape: "0:0", rects: [outside] }] };

    expect(translateMaskSet(set, crop)).toEqual({ rects: [], clocks: [] });
  });

  test("leaves the clocks unknown when they were unknown", () => {
    expect(translateMaskSet({ rects: [] }, crop)).toEqual({ rects: [] });
  });
});
