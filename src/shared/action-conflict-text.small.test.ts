import { describe, expect, test } from "bun:test";

import {
  type ConflictAction,
  conflictReason,
  conflictText,
  isRequestConflictReason,
  requestConflictText,
} from "@/shared/action-conflict-text";

const TEXTS: readonly (readonly [ConflictAction, string, string])[] = [
  ["hold", "この項目は今、保留にできません。", "今、保留にできません。"],
  ["release", "この項目は今、保留を解けません。", "今、保留を解けません。"],
  ["pause", "この項目は今、一時停止できません。", "今、一時停止できません。"],
  ["resume", "この項目は今、再開できません。", "今、再開できません。"],
  ["cancel", "この項目は今、中止できません。", "今、中止できません。"],
  ["retry", "この項目は今、やり直せません。", "今、やり直せません。"],
  ["uncancel", "この項目は、もう元に戻せません。", "もう元に戻せません。"],
  [
    "withdraw",
    "この項目は今、修正の依頼を取り消せません。",
    "今、修正の依頼を取り消せません。",
  ],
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

describe("requestConflictText", () => {
  test.each([
    ["not_change_requestable", "この項目は今、修正を依頼できません。"],
    [
      "setup_not_change_requestable",
      "初期設定の項目には、修正を依頼できません。",
    ],
    [
      "change_request_queued",
      "この項目には、実行を始めていない修正依頼が、もうあります。",
    ],
  ] as const)("says why the request was refused (%s)", (reason, text) => {
    expect(requestConflictText(reason)).toBe(text);
  });

  test("falls back to the text of an item that cannot take a request", () => {
    expect(requestConflictText(undefined)).toBe(
      "この項目は今、修正を依頼できません。",
    );
  });
});

describe("isRequestConflictReason", () => {
  test.each([
    ["a reason of the request", "change_request_queued", true],
    ["a reason of another operation", "not_retryable", false],
    ["a name of the object prototype", "toString", false],
    ["a value that is not a string", 409, false],
  ] as const)("tells %s", (_case, value, expected) => {
    expect(isRequestConflictReason(value)).toBe(expected);
  });
});
