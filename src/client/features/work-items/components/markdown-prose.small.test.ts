import { describe, expect, test } from "bun:test";

import {
  proseClassName,
  proseHeadingClassName,
} from "@/client/features/work-items/components/markdown-prose";

describe("proseHeadingClassName", () => {
  test.each([
    ["h2", 2, "prose-h2:text-[1.25em]", "text-[1.25em]"],
    ["h3", 3, "prose-h3:text-[1.125em]", "text-[1.125em]"],
  ] as const)(
    "has the size of the heading of the description (%s)",
    (_name, level, inProse, own) => {
      expect([
        proseClassName().includes(inProse),
        proseHeadingClassName(level).split(" ").includes(own),
      ]).toEqual([true, true]);
    },
  );

  test("has the weight and the tracking of the headings of the description", () => {
    expect(proseHeadingClassName(2).split(" ")).toEqual(
      expect.arrayContaining(["font-semibold", "tracking-tight"]),
    );
  });

  test("has the margins of the headings of the description", () => {
    expect(proseHeadingClassName(3).split(" ")).toEqual(
      expect.arrayContaining(["mt-[1.5em]", "mb-[.5em]"]),
    );
  });

  test.each([
    ["margin before", "[&_:is(h1,h2,h3,h4,h5,h6)]:mt-[1.5em]"],
    ["margin after", "[&_:is(h1,h2,h3,h4,h5,h6)]:mb-[.5em]"],
    ["line height", "[&_:is(h1,h2,h3,h4,h5,h6)]:leading-snug"],
  ])("matches the %s of the description", (_name, inProse) => {
    expect(proseClassName()).toContain(inProse);
  });
});

describe("proseClassName tables", () => {
  test("wraps a cell of prose at 36em or four fifths of the screen", () => {
    expect(proseClassName()).toContain("[&_:is(th,td)]:max-w-[min(36em,80vw)]");
  });

  test("does not wrap code in a cell, so that a path stays on one line", () => {
    expect(proseClassName()).toContain("[&_:is(th,td)_code]:whitespace-nowrap");
  });

  test("does not balance the lines of a cell, which crashed Chrome on a wide table", () => {
    expect(proseClassName()).toContain("[&_:is(th,td)]:text-wrap");
  });

  test("stops a table at the width of its content", () => {
    expect(proseClassName()).toContain("prose-table:w-max");
  });
});
