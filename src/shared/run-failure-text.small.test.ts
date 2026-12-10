import { describe, expect, test } from "bun:test";

import { FAILURE_TEXTS } from "@/shared/run-failure-text";

describe("FAILURE_TEXTS", () => {
  test.each([
    ["conflict_unsupported", "ファクトリーでは解消できない衝突です"],
    ["conflict_unresolved", "衝突を解消できませんでした"],
    [
      "review_state_unsafe",
      "承認か自動マージがあるか、読めなかったため、ファクトリーが並べた衝突の解消を進めませんでした",
    ],
  ] as const)(
    "names the failure of a conflict resolution (%s)",
    (kind, text) => {
      expect(FAILURE_TEXTS[kind]).toBe(text);
    },
  );

  test("ends no text with a full stop, so that a label reads like the others", () => {
    expect(
      Object.values(FAILURE_TEXTS).filter((text) => text.endsWith("。")),
    ).toEqual([]);
  });
});
