import { describe, expect, test } from "bun:test";

import { currentHeadingId, readingLine } from "@/client/lib/scroll-spy";

const POSITIONS = [
  { id: "a", top: -400 },
  { id: "b", top: 50 },
  { id: "c", top: 600 },
];

describe("currentHeadingId", () => {
  test("is the last heading that has crossed the reading line", () => {
    expect(currentHeadingId(POSITIONS, 240, false)).toBe("b");
  });

  test("counts a heading that is right on the line as crossed", () => {
    expect(currentHeadingId(POSITIONS, 600, false)).toBe("c");
  });

  test("is the first heading before any heading has crossed the line", () => {
    expect(
      currentHeadingId(
        [
          { id: "a", top: 300 },
          { id: "b", top: 900 },
        ],
        240,
        false,
      ),
    ).toBe("a");
  });

  test("is the last heading at the end of the page, even if it has not crossed the line", () => {
    expect(currentHeadingId(POSITIONS, 240, true)).toBe("c");
  });

  test("is null without headings", () => {
    expect(currentHeadingId([], 240, false)).toBeNull();
  });

  test("is null without headings at the end of the page", () => {
    expect(currentHeadingId([], 240, true)).toBeNull();
  });
});

describe("readingLine", () => {
  test("is three tenths of the height of the screen", () => {
    expect(readingLine(800)).toBe(240);
  });
});
