import { describe, expect, test } from "bun:test";

import {
  type ConflictAction,
  conflictActionOf,
  conflictReason,
  conflictText,
} from "@/shared/action-conflict-text";

const TEXTS: readonly (readonly [ConflictAction, string, string])[] = [
  ["hold", "この項目は今、保留にできません。", "今、保留にできません。"],
  ["release", "この項目は今、保留を解けません。", "今、保留を解けません。"],
  ["pause", "この項目は今、一時停止できません。", "今、一時停止できません。"],
  ["resume", "この項目は今、再開できません。", "今、再開できません。"],
  ["cancel", "この項目は今、中止できません。", "今、中止できません。"],
  ["retry", "この項目は今、やり直せません。", "今、やり直せません。"],
  ["uncancel", "この項目は、もう元に戻せません。", "もう元に戻せません。"],
];

describe("conflictText", () => {
  test.each(TEXTS)("names the item as the subject (%s)", (action, text) => {
    expect(conflictText(action)).toBe(text);
  });
});

describe("conflictReason", () => {
  test.each(TEXTS)("leaves out the subject (%s)", (action, _text, reason) => {
    expect(conflictReason(action)).toBe(reason);
  });
});

describe("conflictActionOf", () => {
  test.each<[string, ConflictAction]>([
    ["not_holdable", "hold"],
    ["not_releasable", "release"],
    ["not_pausable", "pause"],
    ["not_resumable", "resume"],
    ["not_cancelable", "cancel"],
    ["not_retryable", "retry"],
    ["not_undoable", "uncancel"],
  ])("names the action of the reason code %s", (code, action) => {
    expect(conflictActionOf(code)).toBe(action);
  });

  test.each(["anchor_not_found", "constructor", ""])(
    "gives no action for the code %p",
    (code) => {
      expect(conflictActionOf(code)).toBeUndefined();
    },
  );
});
