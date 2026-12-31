import { describe, expect, test } from "bun:test";

import {
  mockupLimitPlaceText,
  mockupLine,
  type MockupView,
} from "@/shared/design-mockup-text";
import { STAGE_LIMIT_PLACE_TEXT } from "@/shared/limit-place-text";

describe("mockupLine", () => {
  test.each<[string, MockupView, boolean, string]>([
    [
      "a mockup",
      { outcome: "drawn", reason: null, assumptions: [] },
      true,
      "画面のモックアップ: 画面で見られます",
    ],
    [
      "a change without a screen",
      { outcome: "not_needed", reason: "Only the wording changes." },
      true,
      "画面のモックアップ: Only the wording changes.",
    ],
    [
      "a change without a screen, outside a terminal",
      { outcome: "not_needed", reason: "Only the wording changes." },
      false,
      "画面のモックアップ: なし",
    ],
    [
      "a failure",
      { outcome: "failed", reason: "no_mockup" },
      false,
      "画面のモックアップ: 作れませんでした（決まった形のモックアップが得られなかったため）",
    ],
    [
      "a skip",
      { outcome: "skipped", reason: "budget_short" },
      false,
      "画面のモックアップ: 作れませんでした（1回の実行の残りの金額が足りなかったため）",
    ],
  ])("tells %s in one line", (_name, mockup, showText, expected) => {
    expect(mockupLine(mockup, showText)).toBe(expected);
  });
});

describe("mockupLimitPlaceText", () => {
  test("tells where to change the limit that stopped the mockup", () => {
    expect(
      mockupLimitPlaceText({ outcome: "failed", reason: "time_cap" }),
    ).toBe(STAGE_LIMIT_PLACE_TEXT);
  });

  test("does not read the text of the agent as a reason", () => {
    expect(
      mockupLimitPlaceText({ outcome: "not_needed", reason: "time_cap" }),
    ).toBeUndefined();
  });
});
