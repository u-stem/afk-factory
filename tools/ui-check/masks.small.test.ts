import { describe, expect, test } from "bun:test";

import {
  CLOCK_PATTERN_SOURCE,
  clockSpans,
  COLLECT_MASKS,
  masksSchema,
} from "./masks";

describe("clockSpans", () => {
  test.each([
    ["2026年12月4日 10:00"],
    ["12月4日 10:00"],
    ["12月5日"],
    ["9:05"],
    ["2025年12月4日"],
    ["2025年12月4日 9:05"],
    ["1 分未満"],
    ["12 分"],
    ["1 時間"],
    ["1 時間 5 分"],
  ])("finds %s as one span", (clock) => {
    expect(clockSpans([`前 ${clock} 後`], CLOCK_PATTERN_SOURCE)).toEqual([
      { startNode: 0, startOffset: 2, endNode: 0, endOffset: 2 + clock.length },
    ]);
  });

  test.each([["$0.12"], ["34%"], ["#12"], ["store-web"], ["5 時"], ["12/04"]])(
    "finds nothing in %s",
    (text) => {
      expect(clockSpans([text], CLOCK_PATTERN_SOURCE)).toEqual([]);
    },
  );

  test("finds a span split across nodes", () => {
    expect(clockSpans(["経過 12", " 分"], CLOCK_PATTERN_SOURCE)).toEqual([
      { startNode: 0, startOffset: 3, endNode: 1, endOffset: 2 },
    ]);
  });

  test("starts a span in the node that holds its first character", () => {
    expect(clockSpans(["a", "", "9:05"], CLOCK_PATTERN_SOURCE)).toEqual([
      { startNode: 2, startOffset: 0, endNode: 2, endOffset: 4 },
    ]);
  });

  test("ends a span in the node that holds its last character", () => {
    expect(clockSpans(["9:05", "", "a"], CLOCK_PATTERN_SOURCE)).toEqual([
      { startNode: 0, startOffset: 0, endNode: 0, endOffset: 4 },
    ]);
  });

  test("finds every span in the text", () => {
    expect(clockSpans(["9:05 と 10:00"], CLOCK_PATTERN_SOURCE)).toHaveLength(2);
  });
});

describe("COLLECT_MASKS", () => {
  test("is a script the page can parse", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });

    expect(() => transpiler.transformSync(COLLECT_MASKS)).not.toThrow();
  });
});

describe("masksSchema", () => {
  test("accepts rects by image name", () => {
    const masks = { "settings-light": [{ x: 0, y: 4, width: 10, height: 2 }] };

    expect(masksSchema.parse(masks)).toEqual(masks);
  });

  test.each([
    ["a fractional coordinate", { a: [{ x: 1.5, y: 0, width: 1, height: 1 }] }],
    ["a negative width", { a: [{ x: 0, y: 0, width: -1, height: 1 }] }],
    ["rects that are not a list", { a: { x: 0, y: 0, width: 1, height: 1 } }],
  ])("rejects %s", (_name, masks) => {
    expect(masksSchema.safeParse(masks).success).toBe(false);
  });
});
