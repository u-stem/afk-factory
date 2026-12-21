import { describe, expect, test } from "bun:test";

import { FLOW_PATTERN_NAMES } from "@/server/domain/flow-pattern";
import { flowOf, WORK_ITEM_KINDS } from "@/server/domain/work-item";
import {
  checkSplit,
  type DesignChild,
  isSplittable,
} from "@/server/domain/work-item-split";

const SPLITTABLE = { criteriaCount: 3, splittable: true };

const child = (
  order: number,
  criteria: number[],
  dependsOn: number[] = [],
): DesignChild => ({
  title: `Child ${order}`,
  description: `Do part ${order}.`,
  criteria,
  order,
  dependsOn,
});

const split = (...children: DesignChild[]) => ({
  children,
  noSplitReason: "",
});

describe("checkSplit", () => {
  test("accepts children that share out every criterion once", () => {
    expect(
      checkSplit(split(child(1, [1, 3]), child(2, [2], [1])), SPLITTABLE),
    ).toBeUndefined();
  });

  test("accepts children listed out of their order", () => {
    expect(
      checkSplit(split(child(2, [2], [1]), child(1, [1, 3])), SPLITTABLE),
    ).toBeUndefined();
  });

  test("accepts no children, with or without a reason", () => {
    expect(checkSplit(split(), SPLITTABLE)).toBeUndefined();
    expect(
      checkSplit({ children: [], noSplitReason: "Small" }, SPLITTABLE),
    ).toBeUndefined();
  });

  test("accepts no children for an item that may not split", () => {
    expect(
      checkSplit(split(), { criteriaCount: undefined, splittable: false }),
    ).toBeUndefined();
  });

  test.each([
    ["an item that may not split", { criteriaCount: 3, splittable: false }],
    [
      "a pattern without criteria",
      { criteriaCount: undefined, splittable: true },
    ],
  ])("refuses children for %s", (_case, context) => {
    expect(checkSplit(split(child(1, [1, 2, 3])), context)).toBe(
      "not_splittable",
    );
  });

  test.each([
    ["title", { ...child(1, [1, 2, 3]), title: "" }],
    ["description", { ...child(1, [1, 2, 3]), description: "" }],
    ["list of criteria", { ...child(1, []), order: 2 }],
  ])("refuses a child with an empty %s", (_field, blank) => {
    expect(checkSplit(split(blank), SPLITTABLE)).toBe("blank_child");
  });

  test("refuses a criterion that no child takes", () => {
    expect(checkSplit(split(child(1, [1]), child(2, [3])), SPLITTABLE)).toBe(
      "gap",
    );
  });

  test("refuses a criterion that two children take", () => {
    expect(
      checkSplit(split(child(1, [1, 2]), child(2, [2, 3])), SPLITTABLE),
    ).toBe("overlap");
  });

  test("refuses a criterion that one child takes twice", () => {
    expect(checkSplit(split(child(1, [1, 2, 2, 3])), SPLITTABLE)).toBe(
      "overlap",
    );
  });

  test.each([
    ["zero", 0],
    ["past the last criterion", 4],
    ["not a whole number", 1.5],
  ])("refuses a criterion number that is %s", (_case, number) => {
    expect(checkSplit(split(child(1, [1, 2, 3, number])), SPLITTABLE)).toBe(
      "out_of_range",
    );
  });

  test.each([
    ["starts past 1", [2, 3]],
    ["repeats a number", [1, 1]],
    ["skips a number", [1, 3]],
    ["is not a whole number", [1, 1.5]],
  ])("refuses an order that %s", (_case, [first = 0, second = 0]) => {
    expect(
      checkSplit(split(child(first, [1, 2]), child(second, [3])), SPLITTABLE),
    ).toBe("order");
  });

  test.each([
    ["itself", 2],
    ["a later child", 3],
    ["no child", 0],
    ["no whole order", 1.5],
  ])("refuses a child that depends on %s", (_case, target) => {
    expect(
      checkSplit(
        split(child(1, [1]), child(2, [2], [target]), child(3, [3])),
        SPLITTABLE,
      ),
    ).toBe("forward_dependency");
  });

  test("accepts a child that names the same earlier child twice", () => {
    expect(
      checkSplit(split(child(1, [1, 2]), child(2, [3], [1, 1])), SPLITTABLE),
    ).toBeUndefined();
  });

  test("refuses children that depend on each other in a loop", () => {
    expect(
      checkSplit(split(child(1, [1, 2], [2]), child(2, [3], [1])), SPLITTABLE),
    ).toBe("forward_dependency");
  });
});

describe("isSplittable", () => {
  const SPLITTABLE_KINDS = ["feature", "bug", "chore"];

  test.each(WORK_ITEM_KINDS)(
    "lets a %s item split only in the pattern with both documents",
    (kind) => {
      expect(
        FLOW_PATTERN_NAMES.filter((pattern) =>
          isSplittable(pattern, flowOf(kind)),
        ),
      ).toEqual(
        SPLITTABLE_KINDS.includes(kind) ? ["requirements_design_first"] : [],
      );
    },
  );
});
