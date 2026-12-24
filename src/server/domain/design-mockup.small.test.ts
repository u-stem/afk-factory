import { describe, expect, test } from "bun:test";

import {
  canonicalMockupText,
  isMockupFailureReason,
  isMockupSkipReason,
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
  const TEXT = canonicalMockupText({ html: "<p>a</p>", openPoints: ["b"] });

  test("differs for another HTML", () => {
    expect(
      canonicalMockupText({ html: "<p>c</p>", openPoints: ["b"] }),
    ).not.toBe(TEXT);
  });

  test("differs for other open points", () => {
    expect(
      canonicalMockupText({ html: "<p>a</p>", openPoints: ["c"] }),
    ).not.toBe(TEXT);
  });
});
