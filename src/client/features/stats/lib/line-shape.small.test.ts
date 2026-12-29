import { describe, expect, test } from "bun:test";

import {
  areaPath,
  linePath,
  linePoints,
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

describe("linePath", () => {
  test("moves to the first point and draws lines to the others", () => {
    expect(linePath(linePoints([2, 4], 4))).toBe("M 25 50 L 75 0");
  });

  test("joins the points on both sides of missing values", () => {
    expect(linePath(linePoints([2, null, null, 4], 4))).toBe(
      "M 12.5 50 L 87.5 0",
    );
  });

  test("does not reach into the missing values at the ends", () => {
    expect(linePath(linePoints([null, 2, 4, null], 4))).toBe(
      "M 37.5 50 L 62.5 0",
    );
  });

  test("has no path for a lone point", () => {
    expect(linePath(linePoints([null, 2, null], 4))).toBeUndefined();
  });

  test("has no path when every value is missing", () => {
    expect(linePath(linePoints([null, null], 4))).toBeUndefined();
  });
});

describe("areaPath", () => {
  test("closes the line down to the bottom edge", () => {
    expect(areaPath(linePoints([2, null, 4], 4))).toBe(
      "M 16.67 100 L 16.67 50 L 83.33 0 L 83.33 100 Z",
    );
  });

  test("has no area for a lone point", () => {
    expect(areaPath(linePoints([2], 4))).toBeUndefined();
  });
});

describe("sparklineOf", () => {
  test("draws nothing when only one bucket has a value", () => {
    expect(sparklineOf([null, 3, null], "line")).toBeUndefined();
  });

  test("draws a line when two buckets have a value", () => {
    expect(sparklineOf([null, 3, 4], "line")).toEqual({
      form: "line",
      path: "M 50 25 L 83.33 0",
      dots: [
        { x: 50, y: 25 },
        { x: 83.33, y: 0 },
      ],
    });
  });

  test("joins the valued buckets over the missing ones", () => {
    const sparkline = sparklineOf([1, null, 2], "line");
    expect(sparkline?.form === "line" && sparkline.path).toBe(
      "M 16.67 50 L 83.33 0",
    );
  });

  test("keeps a dot at a valued bucket between missing ones", () => {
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

  test("scales a line of zeros to the bottom edge", () => {
    expect(sparklineOf([0, 0], "line")).toEqual({
      form: "line",
      path: "M 25 100 L 75 100",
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
