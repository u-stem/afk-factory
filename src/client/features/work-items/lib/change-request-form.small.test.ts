import { describe, expect, test } from "bun:test";

import {
  changeRequestDraftKey,
  dropsDraftAfterRequestFailure,
  isBlankRequest,
  isChangeRequestDraftStale,
  parseChangeRequestDraft,
  reloadsAfterRequestFailure,
  requestFailureErrors,
  serializeChangeRequestDraft,
} from "@/client/features/work-items/lib/change-request-form";

describe("changeRequestDraftKey", () => {
  test("is different for each item", () => {
    expect(changeRequestDraftKey("a")).not.toBe(changeRequestDraftKey("b"));
  });
});

describe("isBlankRequest", () => {
  test.each([
    ["nothing", "", true],
    ["spaces and line breaks", " \n\t ", true],
    ["a word", " 直す ", false],
  ] as const)("tells %s", (_case, content, expected) => {
    expect(isBlankRequest(content)).toBe(expected);
  });
});

describe("the draft of a change request", () => {
  test("keeps the text as it was written", () => {
    const content = "  名前を直す\n\n理由は後で書く  ";

    expect(parseChangeRequestDraft(serializeChangeRequestDraft(content))).toBe(
      content,
    );
  });

  test("is not saved while nothing is written", () => {
    expect(serializeChangeRequestDraft(" \n ")).toBeNull();
  });

  test.each([
    ["nothing saved", null],
    ["only spaces saved", "  "],
  ])("is not restored (%s)", (_case, saved) => {
    expect(parseChangeRequestDraft(saved)).toBeUndefined();
  });
});

describe("requestFailureErrors", () => {
  test("puts the error of the content under the field", () => {
    const errors = requestFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "content", code: "required" }],
    });

    expect(errors.fields.content).toBe("入力してください。");
  });

  test("tells the limit from the value the server returned", () => {
    const errors = requestFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "content", code: "too_long", max: 4000 }],
    });

    expect(errors.fields.content).toBe("4000文字以内で入力してください。");
  });

  test("puts an error that no field owns near the button", () => {
    const errors = requestFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "", code: "invalid_type" }],
    });

    expect(errors.form).toBe("入力の形式が正しくありません。");
  });

  test.each([
    [
      "an item that left review",
      "not_change_requestable",
      "このタスクは、今は修正を依頼できません。",
    ],
    [
      "a setup item",
      "setup_not_change_requestable",
      "初期設定のタスクには修正を依頼できません。",
    ],
    [
      "a queued request that holds the most entries",
      "change_request_full",
      "並んでいる依頼は中身の上限に達しています。実行が始まった後にもう一度依頼してください。",
    ],
    [
      "a reason that the screen does not know",
      undefined,
      "このタスクは、今は修正を依頼できません。",
    ],
  ] as const)(
    "says why a conflict was refused (%s)",
    (_case, conflict, text) => {
      const errors = requestFailureErrors({
        ok: false,
        reason: "conflict",
        conflict,
      });

      expect(errors.form).toBe(text);
    },
  );

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度試してください。"],
    ["server", "サーバーでエラーが起きました。もう一度試してください。"],
    ["not_found", "このタスクは見つかりません。"],
  ] as const)("says what went wrong (%s)", (reason, text) => {
    expect(requestFailureErrors({ ok: false, reason }).form).toBe(text);
  });
});

describe("reloadsAfterRequestFailure", () => {
  test.each([
    ["an item that left review", { conflict: "not_change_requestable" }],
    ["a reason that the screen does not know", { conflict: undefined }],
  ] as const)("reloads after %s", (_case, { conflict }) => {
    expect(
      reloadsAfterRequestFailure({ ok: false, reason: "conflict", conflict }),
    ).toBe(true);
  });

  test("reloads when the item is gone", () => {
    expect(reloadsAfterRequestFailure({ ok: false, reason: "not_found" })).toBe(
      true,
    );
  });

  test("does not reload for a setup item, which never changes", () => {
    expect(
      reloadsAfterRequestFailure({
        ok: false,
        reason: "conflict",
        conflict: "setup_not_change_requestable",
      }),
    ).toBe(false);
  });

  test("reloads when the queued request is full, to show it", () => {
    expect(
      reloadsAfterRequestFailure({
        ok: false,
        reason: "conflict",
        conflict: "change_request_full",
      }),
    ).toBe(true);
  });

  test.each(["network", "server"] as const)(
    "does not reload after a failure to connect (%s)",
    (reason) => {
      expect(reloadsAfterRequestFailure({ ok: false, reason })).toBe(false);
    },
  );

  test("does not reload after an input that does not fit", () => {
    expect(
      reloadsAfterRequestFailure({
        ok: false,
        reason: "invalid",
        errors: [],
      }),
    ).toBe(false);
  });
});

describe("dropsDraftAfterRequestFailure", () => {
  test.each([
    ["the item is gone", { ok: false, reason: "not_found" }],
    [
      "the item is not in review any more",
      { ok: false, reason: "conflict", conflict: "not_change_requestable" },
    ],
    [
      "the item is a setup item",
      {
        ok: false,
        reason: "conflict",
        conflict: "setup_not_change_requestable",
      },
    ],
  ] as const)("drops the draft when %s", (_case, failure) => {
    expect(dropsDraftAfterRequestFailure(failure)).toBe(true);
  });

  test.each([
    [
      "the server gave a reason this screen does not know",
      { ok: false, reason: "conflict", conflict: undefined },
    ],
    [
      "the queued request is full",
      { ok: false, reason: "conflict", conflict: "change_request_full" },
    ],
    ["the content was refused", { ok: false, reason: "invalid", errors: [] }],
    ["the connection failed", { ok: false, reason: "network" }],
    ["the server failed", { ok: false, reason: "server" }],
  ] as const)("keeps the draft when %s", (_case, failure) => {
    expect(dropsDraftAfterRequestFailure(failure)).toBe(false);
  });
});

describe("isChangeRequestDraftStale", () => {
  test.each(["done", "canceled"] as const)(
    "is true for an item that is %s",
    (status) => {
      expect(isChangeRequestDraftStale(status)).toBe(true);
    },
  );

  test.each([
    "todo",
    "running",
    "paused",
    "failed",
    "on_hold",
    "in_review",
  ] as const)("is false for an item that is %s", (status) => {
    expect(isChangeRequestDraftStale(status)).toBe(false);
  });
});
