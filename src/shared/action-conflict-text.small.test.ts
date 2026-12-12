import { describe, expect, test } from "bun:test";

import {
  CLOSE_AND_CANCEL_TEXTS,
  CLOSE_AND_RETRY_TEXTS,
  closeAndCancelConflictOf,
  closeAndRetryConflictOf,
  closeFailureCodeOf,
  COMPLETE_NO_CHANGE_CONFLICT_TEXTS,
  completeNoChangeConflictOf,
  CONFIRM_CONFLICT_TEXTS,
  confirmConflictOf,
  type ConflictAction,
  conflictReason,
  conflictText,
  CONTINUE_CONFLICT_TEXTS,
  continueConflictOf,
  requestConflictReasonOf,
  requestConflictText,
  resolutionConflictReasonOf,
  resolutionConflictText,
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
      "change_request_full",
      "並んでいる依頼は、中身の上限に達しています。実行が始まった後に、もう一度依頼してください。",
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
      { reason: "setup_not_change_requestable" },
      "setup_not_change_requestable",
    ],
    [
      "the reason of a request that is full",
      { reason: "change_request_full" },
      "change_request_full",
    ],
    ["a reason of another operation", { reason: "not_retryable" }, undefined],
    ["a name of the object prototype", { reason: "toString" }, undefined],
    ["a reason that is not a string", { reason: 409 }, undefined],
    ["a body without a reason", { error: "conflict" }, undefined],
    ["a body that is null", null, undefined],
    ["a body that is a string", "not_change_requestable", undefined],
    ["a body that is a number", 409, undefined],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(requestConflictReasonOf(body)).toBe(expected);
  });
});

describe("resolutionConflictText", () => {
  test.each([
    ["not_conflicting", "PR は、既定のブランチと衝突していません。"],
    ["not_change_requestable", "この項目は今、衝突の解消を頼めません。"],
    [
      "setup_not_change_requestable",
      "初期設定の項目には、衝突の解消を頼めません。",
    ],
    [
      "change_request_full",
      "並んでいる依頼は、中身の上限に達しています。実行が始まった後に、もう一度頼んでください。",
    ],
  ] as const)("says why the request was refused (%s)", (reason, text) => {
    expect(resolutionConflictText(reason)).toBe(text);
  });

  test("falls back to the text of an item that cannot take a request", () => {
    expect(resolutionConflictText(undefined)).toBe(
      "この項目は今、衝突の解消を頼めません。",
    );
  });
});

describe("resolutionConflictReasonOf", () => {
  test.each([
    [
      "the reason of a pull request that does not conflict",
      { reason: "not_conflicting" },
      "not_conflicting",
    ],
    [
      "a reason shared with change requests",
      { reason: "change_request_full" },
      "change_request_full",
    ],
    ["a reason of another operation", { reason: "not_retryable" }, undefined],
    ["a name of the object prototype", { reason: "toString" }, undefined],
    ["a reason that is not a string", { reason: 409 }, undefined],
    ["a body without a reason", { error: "conflict" }, undefined],
    ["a body that is null", null, undefined],
    ["a body that is a string", "not_conflicting", undefined],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(resolutionConflictReasonOf(body)).toBe(expected);
  });
});

describe("CLOSE_AND_RETRY_TEXTS", () => {
  test.each([
    ["refused", "この項目は今、PR を閉じてやり直せません。"],
    ["prChanged", "この項目の PR は、確かめたものから変わっています。"],
    ["closed", "PR は閉じましたが、やり直せませんでした。"],
    [
      "closedNotFinished",
      "PR は閉じましたが、項目はまだ中止になっていません。",
    ],
    [
      "closedNotFinishedNext",
      "項目は、次の確認で中止になります。閉じた理由は、「状況」タブで選べます。",
    ],
    ["closeFailed", "PR を閉じられませんでした。"],
    ["closeUnconfirmed", "PR を閉じられたか、確かめられませんでした。"],
    [
      "closeUnconfirmedNext",
      "GitHub で PR を確かめてください。項目は変えていません。",
    ],
  ] as const)("says what happened (%s)", (key, text) => {
    expect(CLOSE_AND_RETRY_TEXTS[key]).toBe(text);
  });
});

describe("CLOSE_AND_CANCEL_TEXTS", () => {
  test.each([
    ["refused", "この項目は今、PR を閉じて中止にできません。"],
    ["prChanged", CLOSE_AND_RETRY_TEXTS.prChanged],
    ["closedNotFinished", CLOSE_AND_RETRY_TEXTS.closedNotFinished],
    ["closedNotFinishedNext", CLOSE_AND_RETRY_TEXTS.closedNotFinishedNext],
    ["closeFailed", CLOSE_AND_RETRY_TEXTS.closeFailed],
    ["closeUnconfirmed", CLOSE_AND_RETRY_TEXTS.closeUnconfirmed],
    ["closeUnconfirmedNext", CLOSE_AND_RETRY_TEXTS.closeUnconfirmedNext],
  ] as const)("says what happened (%s)", (key, text) => {
    expect(CLOSE_AND_CANCEL_TEXTS[key]).toBe(text);
  });
});

describe("closeAndCancelConflictOf", () => {
  test.each([
    ["a pull request that changed", { reason: "pr_changed" }, "pr_changed"],
    [
      "an item left unfinished after the close",
      { reason: "closed_not_finished" },
      "closed_not_finished",
    ],
    ["an item that cannot be closed", { reason: "not_closable" }, "refused"],
    [
      "a reason of the retry, which this operation never gives",
      { reason: "not_retryable" },
      "refused",
    ],
    ["a body without a reason", { error: "Conflict" }, "refused"],
    ["a body that is null", null, "refused"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(closeAndCancelConflictOf(body)).toBe(expected);
  });
});

describe("closeAndRetryConflictOf", () => {
  test.each([
    [
      "a retry that was refused",
      { reason: "not_retryable" },
      "closed_not_retryable",
    ],
    [
      "an item left unfinished after the close",
      { reason: "closed_not_finished" },
      "closed_not_finished",
    ],
    ["a pull request that changed", { reason: "pr_changed" }, "pr_changed"],
    ["an item that cannot be closed", { reason: "not_closable" }, "refused"],
    ["a pull request that already ended", { reason: "conflict" }, "refused"],
    ["a body without a reason", { error: "Conflict" }, "refused"],
    ["a body that is null", null, "refused"],
    ["a body that is a string", "not_retryable", "refused"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(closeAndRetryConflictOf(body)).toBe(expected);
  });
});

describe("closeFailureCodeOf", () => {
  test.each([
    ["a failed close", { code: "close_failed" }, "close_failed"],
    [
      "an unconfirmed close",
      { code: "close_unconfirmed" },
      "close_unconfirmed",
    ],
    ["a code that is not known", { code: "other" }, undefined],
    ["a body without a code", { error: "x" }, undefined],
    ["a body that is null", null, undefined],
    ["a body that is a string", "close_failed", undefined],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(closeFailureCodeOf(body)).toBe(expected);
  });
});

describe("confirmConflictOf", () => {
  test.each([
    [
      "a reason that says the run changed",
      { reason: "run_changed" },
      "run_changed",
    ],
    [
      "a reason that says it cannot be confirmed",
      { reason: "not_confirmable" },
      "not_confirmable",
    ],
    ["a reason that is unknown", { reason: "new" }, "not_confirmable"],
    ["a body without a reason", {}, "not_confirmable"],
    ["a body that is null", null, "not_confirmable"],
    ["a body that is a string", "x", "not_confirmable"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(confirmConflictOf(body)).toBe(expected);
  });

  test("tells each reason in a sentence", () => {
    expect(CONFIRM_CONFLICT_TEXTS).toEqual({
      not_confirmable: "この項目は今、完了にできません。",
      run_changed: "調査の結果が、確かめたものから変わっています。",
    });
  });
});

describe("continueConflictOf", () => {
  test.each([
    [
      "a reason that says the stop changed",
      { reason: "input_request_changed" },
      "input_request_changed",
    ],
    [
      "a reason that says it cannot go on",
      { reason: "not_continuable" },
      "not_continuable",
    ],
    ["a reason that is unknown", { reason: "new" }, "not_continuable"],
    ["a body without a reason", {}, "not_continuable"],
    ["a body that is null", null, "not_continuable"],
    ["a body that is a string", "x", "not_continuable"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(continueConflictOf(body)).toBe(expected);
  });

  test("tells each reason in a sentence", () => {
    expect(CONTINUE_CONFLICT_TEXTS).toEqual({
      not_continuable: "この項目は今、続けられません。",
      input_request_changed:
        "入力待ちの中身が変わりました。もう一度確かめてください。",
    });
  });
});

describe("completeNoChangeConflictOf", () => {
  test.each([
    [
      "a reason that says the stop changed",
      { reason: "input_request_changed" },
      "input_request_changed",
    ],
    [
      "a reason that says the work changed",
      { reason: "work_changed" },
      "work_changed",
    ],
    [
      "a reason that says it cannot be completed",
      { reason: "not_completable" },
      "not_completable",
    ],
    ["a reason that is unknown", { reason: "new" }, "not_completable"],
    ["a body without a reason", {}, "not_completable"],
    ["a body that is null", null, "not_completable"],
    ["a body that is a string", "x", "not_completable"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(completeNoChangeConflictOf(body)).toBe(expected);
  });

  test("tells each reason in a sentence", () => {
    expect(COMPLETE_NO_CHANGE_CONFLICT_TEXTS).toEqual({
      not_completable: "この項目は今、変更不要で完了にできません。",
      input_request_changed:
        "入力待ちの中身が変わりました。もう一度確かめてください。",
      work_changed:
        "作業のフォルダに、エージェントの変更が残っています。変更を捨てるときは「中止」を選んでください。",
    });
  });
});
