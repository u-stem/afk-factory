import { describe, expect, test } from "bun:test";

import {
  AUDIT_REQUEST_CONFLICT_TEXTS,
  auditRequestConflictOf,
  CLOSE_AND_CANCEL_TEXTS,
  CLOSE_AND_RETRY_TEXTS,
  CLOSE_PULL_REQUEST_TEXTS,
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
  gateRedoConflictOf,
  isReviewPostReadFailed,
  isSplitNotRetryable,
  leftoverIssueConflictOf,
  requestConflictReasonOf,
  requestConflictText,
  REREVIEW_CONFLICT_TEXTS,
  rereviewConflictOf,
  resolutionConflictReasonOf,
  resolutionConflictText,
  REVIEW_POST_CONFLICT_TEXTS,
  reviewPostConflictOf,
} from "@/shared/action-conflict-text";

const TEXTS: readonly (readonly [ConflictAction, string, string])[] = [
  ["hold", "このタスクは、今は保留にできません。", "今は保留にできません。"],
  ["release", "このタスクは、今は保留を解けません。", "今は保留を解けません。"],
  [
    "pause",
    "このタスクは、今は一時停止できません。",
    "今は一時停止できません。",
  ],
  ["resume", "このタスクは、今は再開できません。", "今は再開できません。"],
  ["cancel", "このタスクは、今は中止できません。", "今は中止できません。"],
  ["retry", "このタスクは、今はやり直せません。", "今はやり直せません。"],
  ["uncancel", "このタスクは、元に戻せません。", "元に戻せません。"],
  [
    "withdraw",
    "このタスクは、今は修正の依頼を取り消せません。",
    "今は修正の依頼を取り消せません。",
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
    ["not_change_requestable", "このタスクは、今は修正を依頼できません。"],
    [
      "setup_not_change_requestable",
      "初期設定のタスクには修正を依頼できません。",
    ],
    [
      "change_request_full",
      "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
    ],
  ] as const)("says why the request was refused (%s)", (reason, text) => {
    expect(requestConflictText(reason)).toBe(text);
  });

  test("falls back to the text of an item that cannot take a request", () => {
    expect(requestConflictText(undefined)).toBe(
      "このタスクは、今は修正を依頼できません。",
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
    ["not_conflicting", "PR は既定のブランチと衝突していません。"],
    [
      "not_change_requestable",
      "このタスクは、今は衝突の解消を依頼できません。",
    ],
    [
      "setup_not_change_requestable",
      "初期設定のタスクには衝突の解消を依頼できません。",
    ],
    [
      "change_request_full",
      "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
    ],
  ] as const)("says why the request was refused (%s)", (reason, text) => {
    expect(resolutionConflictText(reason)).toBe(text);
  });

  test("falls back to the text of an item that cannot take a request", () => {
    expect(resolutionConflictText(undefined)).toBe(
      "このタスクは、今は衝突の解消を依頼できません。",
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
    ["refused", "このタスクは、今は PR を閉じてやり直せません。"],
    ["prChanged", "このタスクの PR は、確認したときから変わっています。"],
    ["closed", "PR は閉じましたが、やり直せませんでした。"],
    [
      "closedNotFinished",
      "PR は閉じましたが、タスクはまだ中止になっていません。",
    ],
    [
      "closedNotFinishedNext",
      "タスクは次の確認で中止になります。閉じた理由は「状況」タブで選べます。",
    ],
    ["closeFailed", "PR を閉じられませんでした。"],
    ["closeUnconfirmed", "PR を閉じられたか確認できませんでした。"],
    [
      "closeUnconfirmedNext",
      "GitHub で PR を確認してください。タスクは変えていません。",
    ],
  ] as const)("says what happened (%s)", (key, text) => {
    expect(CLOSE_AND_RETRY_TEXTS[key]).toBe(text);
  });
});

describe("CLOSE_AND_CANCEL_TEXTS", () => {
  test("says that the item cannot be canceled now", () => {
    expect(CLOSE_AND_CANCEL_TEXTS.refused).toBe(
      "このタスクは、今は PR を閉じて中止にできません。",
    );
  });

  test.each([
    "prChanged",
    "closedNotFinished",
    "closedNotFinishedNext",
    "closeFailed",
    "closeUnconfirmed",
    "closeUnconfirmedNext",
    "factoryHeld",
    "factoryHeldNext",
  ] as const)("says the shared text as the retry does (%s)", (key) => {
    expect(CLOSE_AND_CANCEL_TEXTS[key]).toBe(CLOSE_PULL_REQUEST_TEXTS[key]);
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
    [
      "a factory that holds new work",
      { reason: "factory_held" },
      "factory_held",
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
    [
      "a factory that holds new work",
      { reason: "factory_held" },
      "factory_held",
    ],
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
      not_confirmable: "このタスクは、今は完了にできません。",
      run_changed: "確認した結果から、今の結果が変わっています。",
    });
  });
});

describe("auditRequestConflictOf", () => {
  test.each([
    ["already_audited"],
    ["repository_not_registered"],
    ["records_unreadable"],
  ] as const)("reads the reason %s", (reason) => {
    expect(auditRequestConflictOf({ reason })).toBe(reason);
  });

  test.each([
    ["a reason that says it cannot be audited", { reason: "not_auditable" }],
    ["a reason that is unknown", { reason: "new" }],
    ["a body without a reason", {}],
    ["a body that is null", null],
    ["a body that is a string", "x"],
  ])("reads %s as a refusal of the state", (_case, body) => {
    expect(auditRequestConflictOf(body)).toBe("not_auditable");
  });

  test("tells each reason in a sentence", () => {
    expect(AUDIT_REQUEST_CONFLICT_TEXTS).toEqual({
      not_auditable: "このタスクの PR は、今は監査できません。",
      already_audited: "このタスクの PR はすでに監査しています。",
      repository_not_registered:
        "PR のリポジトリの登録先を1つに決められないので監査できません。",
      records_unreadable:
        "監査に添える記録を読めなかったので、監査を追加できませんでした。",
    });
  });
});

describe("gateRedoConflictOf", () => {
  test.each([
    [
      "a reason that says the worktree is gone",
      { reason: "worktree_missing" },
      "worktree_missing",
    ],
    [
      "a reason that says the limits are too low for a design",
      { reason: "design_unaffordable" },
      "unaffordable",
    ],
    [
      "a reason that says the limits are too low for requirements",
      { reason: "requirements_unaffordable" },
      "unaffordable",
    ],
    [
      "a reason that says too little is left for a mockup",
      { reason: "mockup_unaffordable" },
      "unaffordable",
    ],
    [
      "a reason that says the document changed",
      { reason: "conflict" },
      "stale",
    ],
    ["a reason that is unknown", { reason: "new" }, "stale"],
    ["a body without a reason", {}, "stale"],
    ["a body that is null", null, "stale"],
    ["a body that is a string", "x", "stale"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(gateRedoConflictOf(body)).toBe(expected);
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
    [
      "a reason that says the folder of the work is gone",
      { reason: "worktree_missing" },
      "worktree_missing",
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
      not_continuable: "このタスクは、今は続けられません。",
      input_request_changed:
        "入力待ちの中身が変わりました。もう一度確認してください。",
      worktree_missing:
        "作業のフォルダが見つからないため、続けられません。やり直してください。",
    });
  });
});

describe("leftoverIssueConflictOf", () => {
  test.each([
    [
      "a reason that says the repository is another",
      { reason: "issue_in_other_repository" },
      "issue_in_other_repository",
    ],
    [
      "a reason that says there is nothing to decide",
      { reason: "issue_not_decidable" },
      "issue_not_decidable",
    ],
    ["a reason that is unknown", { reason: "new" }, "issue_not_decidable"],
    ["a body that is null", null, "issue_not_decidable"],
  ] as const)("reads %s", (_case, body, expected) => {
    expect(leftoverIssueConflictOf(body)).toBe(expected);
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
      not_completable: "このタスクは、今は変更不要で完了にできません。",
      input_request_changed:
        "入力待ちの中身が変わりました。もう一度確認してください。",
      work_changed:
        "作業のフォルダにエージェントの変更が残っています。変更を破棄するときは「中止」を選んでください。",
    });
  });
});

describe("reviewPostConflictOf", () => {
  test.each([
    ["a reason that says the run changed", { reason: "run_changed" }],
    [
      "a reason that says the pull request is not open",
      { reason: "pull_request_not_open" },
    ],
    ["a reason that says the head moved", { reason: "head_moved" }],
  ] as const)("reads %s", (_case, body) => {
    expect(reviewPostConflictOf(body)).toBe(body.reason);
  });

  test.each([
    ["a reason that says it cannot be posted", { reason: "not_postable" }],
    ["a reason that is unknown", { reason: "new" }],
    ["a body without a reason", {}],
    ["a body that is null", null],
    ["a body that is a string", "x"],
  ])("reads %s as a refusal of the state", (_case, body) => {
    expect(reviewPostConflictOf(body)).toBe("not_postable");
  });

  test("tells each reason in a sentence", () => {
    expect(REVIEW_POST_CONFLICT_TEXTS).toEqual({
      not_postable: "このレビューは、今は GitHub に投稿できません。",
      run_changed: "レビューの結果が、確認したときから変わっています。",
      pull_request_not_open: "PR が開いていないので投稿できません。",
      head_moved:
        "PR の先頭がレビューしたコミットから動いたので投稿できません。報告は古いコミットについてのものです。「やり直す」でもう一度レビューできます。",
    });
  });
});

describe("rereviewConflictOf", () => {
  test.each(Object.keys(REREVIEW_CONFLICT_TEXTS))(
    "reads the reason of the server (%s)",
    (reason) => {
      expect<string>(rereviewConflictOf({ reason })).toBe(reason);
    },
  );

  test.each([
    ["a reason that is unknown", { reason: "new" }],
    ["a body without a reason", {}],
    ["a body that is null", null],
  ])("reads %s as a refusal of the state", (_case, body) => {
    expect(rereviewConflictOf(body)).toBe("not_rereviewable");
  });
});

describe("isReviewPostReadFailed", () => {
  test("knows the code of a read that failed", () => {
    expect(isReviewPostReadFailed({ code: "read_failed" })).toBe(true);
  });

  test.each([
    ["another code", { code: "close_failed" }],
    ["a body without a code", {}],
    ["a body that is null", null],
  ])("does not take %s for it", (_case, body) => {
    expect(isReviewPostReadFailed(body)).toBe(false);
  });
});

describe("isSplitNotRetryable", () => {
  test.each([
    [{ error: "Conflict", reason: "split_not_retryable" }, true],
    [{ error: "Conflict", reason: "not_retryable" }, false],
    [null, false],
    [undefined, false],
  ])("answers for %j", (body, expected) => {
    expect(isSplitNotRetryable(body)).toBe(expected);
  });
});
