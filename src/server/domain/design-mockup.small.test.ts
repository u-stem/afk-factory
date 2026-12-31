import { describe, expect, test } from "bun:test";

import {
  canonicalMockupText,
  isMockupFailureReason,
  isMockupSkipReason,
  MOCKUP_LIMITS,
  mockupSkipReason,
  readMockup,
} from "@/server/domain/design-mockup";

describe("isMockupFailureReason", () => {
  test.each([
    ["budget_cap", true],
    ["no_mockup", true],
    ["unreadable_record", true],
    ["budget_short", false],
    [null, false],
  ])("answers %s with %s", (value, expected) => {
    expect(isMockupFailureReason(value)).toBe(expected);
  });
});

describe("isMockupSkipReason", () => {
  test.each([
    ["budget_short", true],
    ["time_short", true],
    ["no_mockup", false],
    [null, false],
  ])("answers %s with %s", (value, expected) => {
    expect(isMockupSkipReason(value)).toBe(expected);
  });
});

describe("canonicalMockupText", () => {
  const MOCKUP = {
    html: "<p>a</p>",
    assumptions: ["left"],
    openPoints: ["b"],
  };

  test.each([
    ["HTML", { html: "<p>c</p>" }],
    ["open points", { openPoints: ["c"] }],
    ["assumptions", { assumptions: ["right"] }],
  ])("differs for other %s", (_name, change) => {
    expect(canonicalMockupText({ ...MOCKUP, ...change })).not.toBe(
      canonicalMockupText(MOCKUP),
    );
  });

  // 欄を足す前に保存した見本の指紋は、この文から取ってある。
  test("stays as it was before for a mockup without assumptions", () => {
    expect(canonicalMockupText({ ...MOCKUP, assumptions: [] })).toBe(
      '["<p>a</p>",["b"]]',
    );
  });
});

describe("mockupSkipReason", () => {
  const { capUsd, capMs, reserveUsd, reserveMs } = MOCKUP_LIMITS;
  const ENOUGH = {
    budgetUsd: capUsd + reserveUsd,
    timeMs: capMs + reserveMs,
  };

  test.each([
    ["exactly enough left", ENOUGH, undefined],
    ["too little budget", { ...ENOUGH, budgetUsd: 1 }, "budget_short"],
    ["too little time", { ...ENOUGH, timeMs: 1 }, "time_short"],
    ["too little of both", { budgetUsd: 1, timeMs: 1 }, "budget_short"],
  ] as const)("answers for %s", (_name, left, expected) => {
    expect(mockupSkipReason(left, MOCKUP_LIMITS)).toBe(expected);
  });
});

describe("readMockup", () => {
  const DRAFT = {
    html: "<p>a</p>",
    reason: null,
    assumptions: [],
    openPoints: [],
  };

  test("takes a mockup with its lists in one line each, up to the limits", () => {
    const openPoints = ["one\ntwo", " ", "three", "four", "five"];
    const assumptions = ["a\nb", " ", "c", "d", "e", "f", "g"];

    expect(readMockup({ ...DRAFT, assumptions, openPoints })).toEqual({
      result: {
        outcome: "drawn",
        reason: null,
        html: "<p>a</p>",
        assumptions: ["a b", "c", "d", "e", "f"],
        openPoints: ["one two", "three", "four"],
      },
    });
  });

  test("takes the reason of a change without a screen", () => {
    expect(
      readMockup({ ...DRAFT, html: null, reason: "Only the log." }),
    ).toEqual({ result: { outcome: "not_needed", reason: "Only the log." } });
  });

  test.each([
    ["an answer in another shape", undefined, "shape"],
    ["neither a mockup nor a reason", { ...DRAFT, html: " " }, "nothing"],
    [
      "a mockup over the limit",
      { ...DRAFT, html: "a".repeat(MOCKUP_LIMITS.html + 1) },
      "too_long",
    ],
  ] as const)("refuses %s", (_name, draft, refusal) => {
    expect(readMockup(draft)).toEqual({ refusal });
  });
});
