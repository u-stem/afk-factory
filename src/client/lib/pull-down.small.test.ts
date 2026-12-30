import { describe, expect, test } from "bun:test";

import { completesPull, pullAxis, pullOffset } from "@/client/lib/pull-down";

const HEIGHT = 800;

describe("pullAxis", () => {
  test.each([
    ["a resting finger", 1, 3, 50, "undecided"],
    ["a pull down", 2, 20, 50, "down"],
    ["a pull that leans to the side but goes down", 15, 20, 50, "down"],
    ["a scroll down the text, with the finger going up", 0, -20, 50, "other"],
    ["a finger going sideways", 20, 10, 50, "other"],
    ["a finger that rested before it moved", 0, 20, 400, "other"],
    ["a finger that still rests", 0, 2, 400, "other"],
  ] as const)("reads %s", (_name, dx, dy, held, expected) => {
    expect(pullAxis(dx, dy, held)).toBe(expected);
  });
});

describe("pullOffset", () => {
  test("starts where the finger was first known to pull, without a jump", () => {
    expect(pullOffset(6, false)).toBe(0);
  });

  test("follows the finger", () => {
    expect(pullOffset(206, false)).toBe(200);
  });

  test("never goes above the top of the screen", () => {
    expect(pullOffset(-50, false)).toBe(0);
  });

  test("gives way only a little when the pane stays", () => {
    expect(pullOffset(206, true)).toBeLessThan(40);
  });
});

describe("completesPull", () => {
  test.each([
    ["a long slow pull", 200, 0, true],
    ["a pull that stops short", 199, 0, false],
    ["a short quick pull", 40, 0.7, true],
    ["a quick touch that hardly moved", 39, 2, false],
    ["a long pull that the finger takes back", 400, -0.3, false],
    ["a long pull that ends with a tremble", 400, -0.05, true],
  ])("%s", (_name, offset, velocity, expected) => {
    expect(completesPull(offset, velocity, HEIGHT)).toBe(expected);
  });
});
