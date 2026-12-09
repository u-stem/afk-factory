import { describe, expect, test } from "bun:test";

import {
  CLOSE_AND_RETRY_TEXTS,
  type ConflictAction,
  conflictReason,
  conflictText,
  requestConflictReasonOf,
  requestConflictText,
  stoppedAfterClose,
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

describe("requestConflictReasonOf", () => {
  test.each([
    [
      "a reason of the request",
      { reason: "change_request_queued" },
      "change_request_queued",
    ],
    ["a reason of another operation", { reason: "not_retryable" }, undefined],
    ["a name of the object prototype", { reason: "toString" }, undefined],
    ["a reason that is not a string", { reason: 409 }, undefined],
    ["a body without a reason", { error: "conflict" }, undefined],
    ["a body that is null", null, undefined],
    ["a body that is a string", "change_request_queued", undefined],
    ["a body that is a number", 409, undefined],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(requestConflictReasonOf(body)).toBe(expected);
  });
});

describe("CLOSE_AND_RETRY_TEXTS", () => {
  test.each([
    ["refused", "この項目は今、PR を閉じてやり直せません。"],
    ["closed", "PR は閉じましたが、やり直せませんでした。"],
    ["closeFailed", "PR を閉じられませんでした。"],
  ] as const)("says what happened (%s)", (key, text) => {
    expect(CLOSE_AND_RETRY_TEXTS[key]).toBe(text);
  });
});

describe("stoppedAfterClose", () => {
  test.each([
    ["a retry that was refused", { reason: "not_retryable" }, true],
    ["an item that cannot be closed", { reason: "not_closable" }, false],
    ["a pull request that already ended", { reason: "conflict" }, false],
    ["a body without a reason", { error: "Conflict" }, false],
    ["a body that is null", null, false],
    ["a body that is a string", "not_retryable", false],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(stoppedAfterClose(body)).toBe(expected);
  });
});
