import { describe, expect, test } from "bun:test";

import {
  marksAdded,
  stepsAfterApproval,
  terminalCells,
} from "@/client/features/work-items/lib/design-overview";

describe("stepsAfterApproval", () => {
  const TURN = [
    { at: "after_merge", text: "Turn it on" },
    { at: "before_merge", text: "Check the name" },
  ] as const;

  test("puts the merge between what comes before and after it", () => {
    expect(stepsAfterApproval(TURN, false)).toEqual([
      "Check the name",
      "PR を確認して、マージする",
      "Turn it on",
    ]);
  });

  test("tells to merge the pull request of every child item of a split", () => {
    expect(stepsAfterApproval([], true)).toEqual([
      "サブタスクごとに、PR を確認してマージする",
    ]);
  });
});

describe("marksAdded", () => {
  test.each([
    ["some are new", [true, false], true],
    ["all are new", [true, true], false],
    ["none is new", [false], true],
  ])("answers when %s", (_name, items, expected) => {
    expect(marksAdded(items.map((added) => ({ added })))).toBe(expected);
  });
});

describe("terminalCells", () => {
  const cell = (text: string, wide: boolean) => ({ text, wide });

  test.each([
    ["narrow letters as one piece", "a  1", [cell("a  1", false)]],
    [
      "every wide letter by itself",
      "件数 2",
      [cell("件", true), cell("数", true), cell(" 2", false)],
    ],
    [
      "a wide letter after narrow ones",
      "PR、",
      [cell("PR", false), cell("、", true)],
    ],
    ["a letter of two code units", "𠮷", [cell("𠮷", true)]],
    ["a mark that is shown as a picture", "✅", [cell("✅", true)]],
    ["nothing from a blank line", "", []],
  ])("cuts %s", (_name, line, expected) => {
    expect(terminalCells(line)).toEqual(expected);
  });
});
