import { describe, expect, test } from "bun:test";

import {
  compareImages,
  compareShapes,
  describeShapeChange,
  formatReport,
  type Outcome,
} from "./compare";
import type { RgbaImage } from "./png";

type Rgba = readonly [number, number, number, number];
const GRAY: Rgba = [100, 100, 100, 255];

// 試験用に、1 色で塗った画像を作る。
function filled(width: number, height: number, color: Rgba = GRAY): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(color, i);
  return { width, height, data };
}

// 試験用に、1 画素だけ色を変えた画像を作る。
function withPixel(
  image: RgbaImage,
  x: number,
  y: number,
  color: Rgba,
): RgbaImage {
  const data = image.data.slice();
  data.set(color, (y * image.width + x) * 4);
  return { ...image, data };
}

function pixelAt(image: RgbaImage, x: number, y: number): number[] {
  const at = (y * image.width + x) * 4;
  return Array.from(image.data.subarray(at, at + 4));
}

describe("compareImages", () => {
  test("counts nothing between equal images", () => {
    expect(compareImages(filled(2, 2), filled(2, 2), []).changedPixels).toBe(0);
  });

  test("counts a pixel whose channel differs by one", () => {
    const current = withPixel(filled(2, 2), 1, 1, [101, 100, 100, 255]);

    expect(compareImages(current, filled(2, 2), []).changedPixels).toBe(1);
  });

  test("leaves out a difference inside a mask", () => {
    const current = withPixel(filled(2, 2), 1, 1, [0, 0, 0, 255]);
    const masks = [{ x: 1, y: 1, width: 1, height: 1 }];

    expect(compareImages(current, filled(2, 2), masks).changedPixels).toBe(0);
  });

  test("clips a mask that reaches past the image", () => {
    const current = withPixel(filled(2, 2), 0, 0, [0, 0, 0, 255]);
    const masks = [{ x: -5, y: -5, width: 100, height: 100 }];

    expect(compareImages(current, filled(2, 2), masks).changedPixels).toBe(0);
  });

  test("counts the pixels only one image has", () => {
    expect(compareImages(filled(2, 2), filled(2, 3), []).changedPixels).toBe(2);
  });

  test("gives the ratio over the outer box", () => {
    const current = withPixel(filled(2, 2), 0, 0, [0, 0, 0, 255]);

    expect(compareImages(current, filled(2, 2), []).ratio).toBe(0.25);
  });

  test("makes the diff as large as the outer box", () => {
    const { diff } = compareImages(filled(2, 1), filled(1, 2), []);

    expect([diff.width, diff.height]).toEqual([2, 2]);
  });

  test.each<[string, number, number, number[]]>([
    ["a faded gray for an equal pixel", 0, 0, [216, 216, 216, 255]],
    ["red for a pixel only the current image has", 1, 0, [255, 0, 0, 255]],
    ["red for a pixel only the baseline has", 0, 1, [255, 0, 0, 255]],
    ["white outside both images", 1, 1, [255, 255, 255, 255]],
  ])("paints %s", (_name, x, y, color) => {
    const { diff } = compareImages(filled(2, 1), filled(1, 2), []);

    expect(pixelAt(diff, x, y)).toEqual(color);
  });

  test("paints a masked pixel light blue", () => {
    const masks = [{ x: 0, y: 0, width: 1, height: 1 }];
    const { diff } = compareImages(filled(1, 1), filled(1, 1), masks);

    expect(pixelAt(diff, 0, 0)).toEqual([191, 219, 254, 255]);
  });

  test("paints a masked pixel outside both images white", () => {
    const masks = [{ x: 1, y: 1, width: 1, height: 1 }];
    const { diff } = compareImages(filled(2, 1), filled(1, 2), masks);

    expect(pixelAt(diff, 1, 1)).toEqual([255, 255, 255, 255]);
  });
});

describe("formatReport", () => {
  const changed = (
    name: string,
    ratio: number,
  ): Extract<Outcome, { kind: "changed" }> => ({
    kind: "changed",
    name,
    ratio,
    diffFile: `run/diff/${name}.png`,
    sizes: null,
    shapes: null,
  });

  test("says there are no changes", () => {
    const outcomes: Outcome[] = [
      { kind: "same", name: "a" },
      { kind: "same", name: "b" },
    ];

    expect(formatReport(outcomes, "base")).toBe(
      "No visual changes against base (2 compared)",
    );
  });

  test("lists the changed images, largest ratio first", () => {
    const outcomes: Outcome[] = [
      changed("small", 0.001),
      { kind: "same", name: "same" },
      changed("large", 0.5),
    ];

    expect(formatReport(outcomes, "base")).toBe(
      [
        "Visual changes against base: 2 of 3",
        "   50.00%  large  run/diff/large.png",
        "    0.10%  small  run/diff/small.png",
      ].join("\n"),
    );
  });

  test("lists equal ratios in plain name order", () => {
    // 大文字は小文字より前に並ぶ。ロケールの照合順(a、B)では逆になる。
    const outcomes: Outcome[] = [changed("a", 0.5), changed("B", 0.5)];

    expect(formatReport(outcomes, "base")).toBe(
      [
        "Visual changes against base: 2 of 2",
        "   50.00%  B  run/diff/B.png",
        "   50.00%  a  run/diff/a.png",
      ].join("\n"),
    );
  });

  test("shows a tiny ratio as under 0.01%", () => {
    expect(formatReport([changed("tiny", 0.00001)], "base")).toBe(
      [
        "Visual changes against base: 1 of 1",
        "   <0.01%  tiny  run/diff/tiny.png",
      ].join("\n"),
    );
  });

  test("notes the sizes when they differ", () => {
    const outcome: Outcome = {
      ...changed("tall", 0.2),
      sizes: {
        baseline: { width: 10, height: 20 },
        current: { width: 10, height: 25 },
      },
    };

    expect(formatReport([outcome], "base")).toBe(
      [
        "Visual changes against base: 1 of 1",
        "   20.00%  tall  run/diff/tall.png (10x20 -> 10x25)",
      ].join("\n"),
    );
  });

  test("tells that only the masked text changed, with the shapes", () => {
    const outcome: Outcome = {
      ...changed("detail", 0),
      diffFile: null,
      shapes: {
        baseline: ["0年0月0日 0:0", "<duration>"],
        current: ["0月0日 0:0", "<duration>"],
      },
    };

    expect(formatReport([outcome], "base")).toBe(
      [
        "Visual changes against base: 1 of 1",
        "     text  detail  (no diff image)",
        '           masked text: #1 "0年0月0日 0:0" -> "0月0日 0:0"',
      ].join("\n"),
    );
  });

  test("adds the shapes to an image whose pixels changed too", () => {
    const outcome: Outcome = {
      ...changed("both", 0.5),
      shapes: { baseline: ["a"], current: ["b"] },
    };

    expect(formatReport([outcome], "base")).toBe(
      [
        "Visual changes against base: 1 of 1",
        "   50.00%  both  run/diff/both.png",
        '           masked text: #1 "a" -> "b"',
      ].join("\n"),
    );
  });

  test("lists the images without a baseline", () => {
    const outcomes: Outcome[] = [
      { kind: "same", name: "a" },
      { kind: "missing", name: "new-screen" },
    ];

    expect(formatReport(outcomes, "base")).toBe(
      [
        "No visual changes against base (1 compared)",
        "No baseline for 1:",
        "  new-screen",
      ].join("\n"),
    );
  });
});

describe("compareShapes", () => {
  test("finds no change in the same shapes", () => {
    expect(
      compareShapes(["0:0", "<duration>"], ["0:0", "<duration>"]),
    ).toBeNull();
  });

  test("finds a change in a different shape", () => {
    expect(compareShapes(["0月0日 0:0"], ["0年0月0日 0:0"])).toEqual({
      baseline: ["0月0日 0:0"],
      current: ["0年0月0日 0:0"],
    });
  });

  test("finds a change in the order of the shapes", () => {
    expect(compareShapes(["a", "b"], ["b", "a"])).not.toBeNull();
  });

  test("finds a change when a text appears", () => {
    expect(compareShapes(["a"], ["a", "a"])).not.toBeNull();
  });

  test.each([
    ["no baseline shapes", undefined, ["a"]],
    ["no current shapes", ["a"], undefined],
    ["neither", undefined, undefined],
  ])("cannot compare when there are %s", (_case, baseline, current) => {
    expect(compareShapes(baseline, current)).toBeNull();
  });
});

describe("describeShapeChange", () => {
  test("shows the position and both shapes", () => {
    expect(
      describeShapeChange({
        baseline: ["0:0", "0月0日 0:0"],
        current: ["0:0", "0年0月0日 0:0"],
      }),
    ).toBe('#2 "0月0日 0:0" -> "0年0月0日 0:0"');
  });

  test("shows the part around the first difference of long shapes", () => {
    const common = "0:0 " + "あ".repeat(40);

    expect(
      describeShapeChange({
        baseline: [`${common}失敗した${"い".repeat(40)}`],
        current: [`${common}成功した${"い".repeat(40)}`],
      }),
    ).toBe(
      `#1 "…${"あ".repeat(12)}失敗した${"い".repeat(32)}…" -> "…${"あ".repeat(12)}成功した${"い".repeat(32)}…"`,
    );
  });

  test("starts at the head when the difference is near it", () => {
    expect(
      describeShapeChange({
        baseline: [`あ${"い".repeat(60)}`],
        current: [`う${"い".repeat(60)}`],
      }),
    ).toBe(`#1 "あ${"い".repeat(47)}…" -> "う${"い".repeat(47)}…"`);
  });

  test("ends at the tail when the difference is near it", () => {
    expect(
      describeShapeChange({
        baseline: [`${"い".repeat(60)}あ`],
        current: [`${"い".repeat(60)}う`],
      }),
    ).toBe(`#1 "…${"い".repeat(12)}あ" -> "…${"い".repeat(12)}う"`);
  });

  test("shows only the first few positions and counts the rest", () => {
    expect(
      describeShapeChange({
        baseline: ["a", "a", "a", "a", "a"],
        current: ["b", "b", "b", "b", "b"],
      }),
    ).toBe('#1 "a" -> "b", #2 "a" -> "b", #3 "a" -> "b", (2 more)');
  });

  test("shows the counts when the number of texts differs", () => {
    expect(describeShapeChange({ baseline: ["a"], current: ["a", "b"] })).toBe(
      "(1 -> 2 texts)",
    );
  });
});
