import { describe, expect, test } from "bun:test";

import {
  followsLoader,
  parseSettingInput,
  typedSettings,
} from "@/client/features/factory/lib/setting-input";

describe("parseSettingInput", () => {
  test.each([
    ["an integer", "60", 60],
    ["a decimal", "0.5", 0.5],
    ["surrounding spaces", " 12 ", 12],
    ["full-width digits", "１２．５", 12.5],
  ])("reads the number (%s)", (_case, text, expected) => {
    expect(parseSettingInput(text)).toBe(expected);
  });

  test.each([
    ["empty", ""],
    ["spaces only", "  "],
    ["letters", "abc"],
  ])("gives NaN for what is not a number (%s)", (_case, text) => {
    expect(parseSettingInput(text)).toBeNaN();
  });
});

describe("followsLoader", () => {
  test.each([
    ["still the previous value", "60", 60, true],
    ["the previous value written differently", "60.0", 60, true],
    ["edited", "45", 60, false],
    ["emptied", "", 60, false],
    ["not a number", "abc", 60, false],
  ])(
    "follows only while the text shows the previous value (%s)",
    (_case, text, previous, expected) => {
      expect(followsLoader(text, previous)).toBe(expected);
    },
  );
});

describe("typedSettings", () => {
  const SAVED = { budgetUsd: 10, timeLimitMinutes: 60 };

  test("lays the typed numbers over the saved ones", () => {
    expect(typedSettings(SAVED, { budgetUsd: "２.5" })).toEqual({
      budgetUsd: 2.5,
      timeLimitMinutes: 60,
    });
  });

  test.each([
    ["an empty text", ""],
    ["a word", "ten"],
    ["zero", "0"],
    ["no text", undefined],
  ])("keeps the saved number for %s", (_name, text) => {
    expect(typedSettings(SAVED, { budgetUsd: text })).toEqual(SAVED);
  });
});
