import { describe, expect, test } from "bun:test";

import {
  areaPath,
  linePath,
  linePoints,
  lineSegments,
  slotCenter,
  sparklineOf,
} from "@/client/features/stats/lib/line-shape";

describe("slotCenter", () => {
  test("is the middle of the first of four slots", () => {
    expect(slotCenter(0, 4)).toBe(12.5);
  });

  test("is the middle of the chart for the only slot", () => {
    expect(slotCenter(0, 1)).toBe(50);
  });

  test("rounds to two decimals", () => {
    expect(slotCenter(0, 3)).toBe(16.67);
  });
});

describe("linePoints", () => {
  test("puts a point in the middle of its slot", () => {
    expect(linePoints([2, 4], 4)).toEqual([
      { index: 0, x: 25, y: 50 },
      { index: 1, x: 75, y: 0 },
    ]);
  });

  test("leaves a gap where the value is missing", () => {
    expect(linePoints([2, null], 4)[1]).toBeUndefined();
  });

  test("puts zero on the bottom edge", () => {
    expect(linePoints([0], 4)[0]?.y).toBe(100);
  });

  test("rounds the coordinates to two decimals", () => {
    expect(linePoints([1, 1, 1], 3)[0]).toEqual({
      index: 0,
      x: 16.67,
      y: 66.67,
    });
  });
});

describe("lineSegments", () => {
  test("has no segment when every value is missing", () => {
    expect(lineSegments([null, null, null], 4)).toEqual([]);
  });

  test("makes one segment of a lone point", () => {
    expect(lineSegments([null, 2, null], 4).map((s) => s.length)).toEqual([1]);
  });

  test("keeps values without a gap in one segment", () => {
    expect(lineSegments([1, 2, 3], 4).map((s) => s.length)).toEqual([3]);
  });

  test("splits the line at a gap in the middle", () => {
    expect(lineSegments([1, null, 3, 4], 4).map((s) => s.length)).toEqual([
      1, 2,
    ]);
  });

  test("starts a segment after missing values at the start", () => {
    expect(
      lineSegments([null, null, 1, 2], 4).map((s) => s.map((p) => p.index)),
    ).toEqual([[2, 3]]);
  });

  test("ends a segment before missing values at the end", () => {
    expect(
      lineSegments([1, 2, null, null], 4).map((s) => s.map((p) => p.index)),
    ).toEqual([[0, 1]]);
  });

  test("never turns a missing value into zero", () => {
    expect(
      lineSegments([0, null, 0], 4).flatMap((s) => s.map((p) => p.index)),
    ).toEqual([0, 2]);
  });
});

describe("linePath", () => {
  test("moves to the first point and draws lines to the others", () => {
    expect(linePath(lineSegments([2, 4], 4).flat())).toBe("M 25 50 L 75 0");
  });

  test("has no path for a lone point", () => {
    expect(linePath([{ index: 0, x: 50, y: 50 }])).toBeUndefined();
  });

  test("has no path for no point", () => {
    expect(linePath([])).toBeUndefined();
  });
});

describe("areaPath", () => {
  test("closes the line down to the bottom edge", () => {
    expect(areaPath(lineSegments([2, 4], 4).flat())).toBe(
      "M 25 100 L 25 50 L 75 0 L 75 100 Z",
    );
  });

  test("has no area for a lone point", () => {
    expect(areaPath([{ index: 0, x: 50, y: 50 }])).toBeUndefined();
  });
});

describe("sparklineOf", () => {
  test("draws nothing when only one bucket has a value", () => {
    expect(sparklineOf([null, 3, null], "line")).toBeUndefined();
  });

  test("draws a line when two buckets have a value", () => {
    expect(sparklineOf([null, 3, 4], "line")).toEqual({
      form: "line",
      paths: ["M 50 25 L 83.33 0"],
      dots: [
        { x: 50, y: 25 },
        { x: 83.33, y: 0 },
      ],
    });
  });

  test("draws an isolated valued bucket as a dot without a path", () => {
    const sparkline = sparklineOf([1, null, 2, null, 3, 4], "line");
    expect(sparkline?.form === "line" && sparkline.paths).toEqual([
      "M 75 25 L 91.67 0",
    ]);
  });

  test("keeps a dot at the isolated valued bucket", () => {
    const sparkline = sparklineOf([1, null, 2, null, 3, 4], "line");
    expect(sparkline?.form === "line" && sparkline.dots[1]).toEqual({
      x: 41.67,
      y: 50,
    });
  });

  test("never puts a dot on a missing value", () => {
    const sparkline = sparklineOf([1, null, 2], "line");
    expect(sparkline?.form === "line" && sparkline.dots).toHaveLength(2);
  });

  test("draws only the segments that have two points", () => {
    expect(sparklineOf([1, 2, null, 3, null, 4, 5], "line")).toEqual({
      form: "line",
      paths: ["M 7.14 80 L 21.43 60", "M 78.57 20 L 92.86 0"],
      dots: [
        { x: 7.14, y: 80 },
        { x: 21.43, y: 60 },
        { x: 50, y: 40 },
        { x: 78.57, y: 20 },
        { x: 92.86, y: 0 },
      ],
    });
  });

  test("scales a line of zeros to the bottom edge", () => {
    expect(sparklineOf([0, 0], "line")).toEqual({
      form: "line",
      paths: ["M 25 100 L 75 100"],
      dots: [
        { x: 25, y: 100 },
        { x: 75, y: 100 },
      ],
    });
  });

  test("draws nothing when only one bucket has a count", () => {
    expect(sparklineOf([0, 3, 0], "bars")).toBeUndefined();
  });

  test("sizes the mini bars against the tallest", () => {
    expect(sparklineOf([0, 2, 4], "bars")).toEqual({
      form: "bars",
      heights: [0, 50, 100],
    });
  });

  test("draws a bar of a missing value as no bar", () => {
    expect(sparklineOf([null, 1, 1], "bars")).toEqual({
      form: "bars",
      heights: [0, 100, 100],
    });
  });
});
