import { describe, expect, test } from "bun:test";

import {
  type Candidate,
  judgeDocImages,
  mergeMasks,
  staleNames,
  type Stored,
  toOutcomes,
} from "./docs-sync";
import type { MaskSet, Rect } from "./masks";
import type { RgbaImage } from "./png";

// 全画素を 1 色にした不透明の画像。
function solid(width: number, height: number, value: number): RgbaImage {
  const data = new Uint8Array(width * height * 4).fill(value);
  return { width, height, data };
}

// 1 画素だけ色を変えた画像。
function withPixel(image: RgbaImage, x: number, y: number): RgbaImage {
  const data = image.data.slice();
  data[(y * image.width + x) * 4] = 7;
  return { ...image, data };
}

// 矩形と、時刻の形の書き方の並び。書き方の並びを省くと、書き方は記録がないものになる。
function maskSet(
  rects: readonly Rect[] = [],
  shapes?: readonly string[],
): MaskSet {
  return {
    rects: [...rects],
    ...(shapes === undefined
      ? {}
      : { clocks: shapes.map((shape) => ({ shape, rects: [] })) }),
  };
}

function candidate(
  image: RgbaImage,
  masks: MaskSet = maskSet([], []),
): Candidate {
  return { name: "a", image, masks };
}

function stored(image: RgbaImage, masks: MaskSet = maskSet([], [])): Stored {
  return { image, masks };
}

const WHITE = solid(4, 4, 255);

describe("judgeDocImages", () => {
  test("reports an image with no stored file as missing", () => {
    expect(judgeDocImages([candidate(WHITE)], new Map())).toMatchObject([
      { kind: "missing", name: "a" },
    ]);
  });

  test("reports identical pixels as the same", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE)],
      new Map([["a", stored(solid(4, 4, 255))]]),
    );

    expect(result?.kind).toBe("same");
  });

  test("reports a changed pixel as changed", () => {
    const [result] = judgeDocImages(
      [candidate(withPixel(WHITE, 1, 1))],
      new Map([["a", stored(WHITE)]]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("ignores a change inside the new mask", () => {
    const [result] = judgeDocImages(
      [
        candidate(
          withPixel(WHITE, 1, 1),
          maskSet([{ x: 1, y: 1, width: 1, height: 1 }], []),
        ),
      ],
      new Map([["a", stored(WHITE)]]),
    );

    expect(result?.kind).toBe("same");
  });

  test("ignores a change inside the stored mask", () => {
    const [result] = judgeDocImages(
      [candidate(withPixel(WHITE, 1, 1))],
      new Map([
        [
          "a",
          stored(WHITE, maskSet([{ x: 0, y: 0, width: 2, height: 2 }], [])),
        ],
      ]),
    );

    expect(result?.kind).toBe("same");
  });

  test("ignores a change inside the rect of a clock", () => {
    const clock = {
      shape: "0:0",
      rects: [{ x: 1, y: 1, width: 1, height: 1 }],
    };
    const [result] = judgeDocImages(
      [candidate(withPixel(WHITE, 1, 1), { rects: [], clocks: [clock] })],
      new Map([["a", stored(WHITE, { rects: [], clocks: [clock] })]]),
    );

    expect(result?.kind).toBe("same");
  });

  test("reports a change outside both masks", () => {
    const [result] = judgeDocImages(
      [
        candidate(
          withPixel(WHITE, 3, 3),
          maskSet([{ x: 0, y: 0, width: 1, height: 1 }], []),
        ),
      ],
      new Map([
        [
          "a",
          stored(WHITE, maskSet([{ x: 1, y: 1, width: 1, height: 1 }], [])),
        ],
      ]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("reports a different size as changed even when a mask covers it", () => {
    const [result] = judgeDocImages(
      [
        candidate(
          solid(4, 6, 255),
          maskSet([{ x: 0, y: 4, width: 4, height: 2 }], []),
        ),
      ],
      new Map([["a", stored(WHITE)]]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("reports a changed format of a masked text as changed when the unmasked pixels are identical", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0月0日 0:0"]))],
      new Map([["a", stored(WHITE, maskSet([], ["0年0月0日 0:0"]))]]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("tells what changed in the shapes", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0月0日 0:0"]))],
      new Map([["a", stored(WHITE, maskSet([], ["0年0月0日 0:0"]))]]),
    );

    expect(result).toMatchObject({
      shapes: { baseline: ["0年0月0日 0:0"], current: ["0月0日 0:0"] },
    });
  });

  test("reports a text that appeared as changed", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0:0", "0:0"]))],
      new Map([["a", stored(WHITE, maskSet([], ["0:0"]))]]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("reports the same shapes with different digits as the same", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0月0日 0:0", "<duration>"]))],
      new Map([
        ["a", stored(WHITE, maskSet([], ["0月0日 0:0", "<duration>"]))],
      ]),
    );

    expect(result?.kind).toBe("same");
  });

  test("reports an image whose stored shapes were never recorded as changed when it shows a text", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0:0"]))],
      new Map([["a", stored(WHITE, maskSet([]))]]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("reports an image whose stored shapes were never recorded as changed even when it shows no text", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], []))],
      new Map([["a", stored(WHITE, maskSet([]))]]),
    );

    expect(result?.kind).toBe("changed");
  });

  test("tells that the stored shapes were not recorded", () => {
    const [result] = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0:0"]))],
      new Map([["a", stored(WHITE, maskSet([]))]]),
    );

    expect(result).toMatchObject({
      shapes: { baseline: ["(not recorded)"], current: ["0:0"] },
    });
  });

  test("returns results in the order of the candidates", () => {
    const results = judgeDocImages(
      [
        { name: "b", image: WHITE, masks: maskSet() },
        { name: "a", image: WHITE, masks: maskSet() },
      ],
      new Map(),
    );

    expect(results.map((result) => result.name)).toEqual(["b", "a"]);
  });
});

describe("staleNames", () => {
  test("returns the stored names that are not in the set", () => {
    expect(staleNames(["a", "b"], ["b", "x", "a", "y"])).toEqual(["x", "y"]);
  });

  test("returns nothing when every stored name is in the set", () => {
    expect(staleNames(["a", "b"], ["a"])).toEqual([]);
  });
});

describe("mergeMasks", () => {
  const rect = { x: 1, y: 2, width: 3, height: 4 };
  const fresh = { x: 9, y: 9, width: 1, height: 1 };
  const old = maskSet([rect], ["0:0"]);
  const written = maskSet([fresh], ["<duration>"]);

  test("keeps the stored masks of an image that was not written", () => {
    expect(mergeMasks(["a"], { a: old }, new Map())).toEqual({ a: old });
  });

  test("replaces the masks of an image that was written", () => {
    expect(mergeMasks(["a"], { a: old }, new Map([["a", written]]))).toEqual({
      a: written,
    });
  });

  test("adds the masks of an image that was not stored", () => {
    expect(mergeMasks(["a"], {}, new Map([["a", written]]))).toEqual({
      a: written,
    });
  });

  test("drops the masks of an image that left the set", () => {
    expect(mergeMasks(["a"], { a: old, gone: old }, new Map())).toEqual({
      a: old,
    });
  });

  test("orders the keys as the set does", () => {
    const masks = mergeMasks(["b", "a"], { a: old, b: old }, new Map());

    expect(Object.keys(masks)).toEqual(["b", "a"]);
  });

  test("leaves out an image that has no masks anywhere", () => {
    expect(mergeMasks(["a"], {}, new Map())).toEqual({});
  });
});

describe("toOutcomes", () => {
  const changed = (): ReturnType<typeof judgeDocImages> =>
    judgeDocImages(
      [candidate(withPixel(WHITE, 0, 0))],
      new Map([["a", stored(WHITE)]]),
    );

  test("keeps missing and same as they are", () => {
    expect(
      toOutcomes(
        [
          { kind: "missing", name: "m", candidate: candidate(WHITE) },
          { kind: "same", name: "s" },
        ],
        new Map(),
      ),
    ).toEqual([
      { kind: "missing", name: "m" },
      { kind: "same", name: "s" },
    ]);
  });

  test("gives a changed image its diff file and ratio", () => {
    const [outcome] = toOutcomes(changed(), new Map([["a", "/diff/a.png"]]));

    expect(outcome).toEqual({
      kind: "changed",
      name: "a",
      ratio: 1 / 16,
      diffFile: "/diff/a.png",
      sizes: null,
      shapes: null,
    });
  });

  test("reports both sizes when the size changed", () => {
    const [judgement] = judgeDocImages(
      [candidate(solid(4, 6, 255))],
      new Map([["a", stored(WHITE)]]),
    );
    if (judgement === undefined) throw new Error("Expected a judgement");

    const [outcome] = toOutcomes([judgement], new Map([["a", "/d.png"]]));

    expect(outcome).toMatchObject({
      sizes: {
        baseline: { width: 4, height: 4 },
        current: { width: 4, height: 6 },
      },
    });
  });

  test("gives an image that changed only in a masked text the shapes and no diff file", () => {
    const judgements = judgeDocImages(
      [candidate(WHITE, maskSet([], ["0月0日 0:0"]))],
      new Map([["a", stored(WHITE, maskSet([], ["0年0月0日 0:0"]))]]),
    );

    expect(toOutcomes(judgements, new Map())).toEqual([
      {
        kind: "changed",
        name: "a",
        ratio: 0,
        diffFile: null,
        sizes: null,
        shapes: { baseline: ["0年0月0日 0:0"], current: ["0月0日 0:0"] },
      },
    ]);
  });
});
