import { describe, expect, test } from "bun:test";

import type { CloseAndRetryResult } from "@/client/features/work-items/api/work-items-api";
import {
  closePullRequestFailureOf,
  closePullRequestText,
} from "@/client/features/work-items/lib/close-pull-request-form";

type Failure = Exclude<CloseAndRetryResult, { readonly ok: true }>;

describe("closePullRequestText", () => {
  test("asks whether to close the pull request", () => {
    expect(closePullRequestText("retry", 7).title).toBe(
      "PR を閉じてやり直しますか",
    );
  });

  test("names the pull request and says that the pull request and the branch stay", () => {
    expect(closePullRequestText("retry", 7).description).toBe(
      "PR #7 を閉じ、新しいブランチで最初から作り直します。閉じた PR とブランチは GitHub に残ります。",
    );
  });
});

describe("closePullRequestText without a number", () => {
  test("names the pull request without its number", () => {
    expect(closePullRequestText("retry", null).description).toBe(
      "この PR を閉じ、新しいブランチで最初から作り直します。閉じた PR とブランチは GitHub に残ります。",
    );
  });
});

describe("closePullRequestFailureOf", () => {
  test.each<[string, Failure, string]>([
    [
      "an item that cannot be closed or a pull request that ended",
      { ok: false, reason: "conflict", conflict: "refused" },
      "このタスクは、今は PR を閉じてやり直せません。",
    ],
    [
      "an item that is gone",
      { ok: false, reason: "not_found" },
      "このタスクは見つかりません。",
    ],
    [
      "a pull request that gh cannot close",
      { ok: false, reason: "close_failed" },
      "PR を閉じられませんでした。",
    ],
    [
      "a pull request that gh did not finish closing",
      { ok: false, reason: "close_unconfirmed" },
      "PR を閉じられたか確認できませんでした。GitHub で PR を確認してください。タスクは変えていません。",
    ],
  ])("says it inline for %s", (_case, failure, message) => {
    expect(closePullRequestFailureOf("retry", failure)).toMatchObject({
      place: "inline",
      message,
    });
  });

  test.each<[string, Failure]>([
    ["a lost connection", { ok: false, reason: "network" }],
    ["a failure of the server", { ok: false, reason: "server" }],
  ])("says it inline for %s", (_case, failure) => {
    expect(closePullRequestFailureOf("retry", failure).place).toBe("inline");
  });

  test("tells with a toast that the pull request was closed but the retry did not follow", () => {
    expect(
      closePullRequestFailureOf("retry", {
        ok: false,
        reason: "conflict",
        conflict: "closed_not_retryable",
      }),
    ).toEqual({
      place: "toast",
      message:
        "PR は閉じましたが、やり直せませんでした。「やり直す」でもう一度試してください。",
      reload: true,
    });
  });

  test("tells with a toast that the pull request was closed and the item follows", () => {
    expect(
      closePullRequestFailureOf("retry", {
        ok: false,
        reason: "conflict",
        conflict: "closed_not_finished",
      }),
    ).toEqual({
      place: "toast",
      message:
        "PR は閉じましたが、タスクはまだ中止になっていません。タスクは次の確認で中止になります。閉じた理由は「状況」タブで選べます。",
      reload: true,
    });
  });

  test("tells with a toast that the pull request changed and nothing was closed", () => {
    expect(
      closePullRequestFailureOf("retry", {
        ok: false,
        reason: "conflict",
        conflict: "pr_changed",
      }),
    ).toEqual({
      place: "toast",
      message:
        "このタスクの PR は、確認したときから変わっています。何も閉じていません。「やり直す」を押し直して今の PR を確認してください。",
      reload: true,
    });
  });

  test.each(["retry", "cancel"] as const)(
    "says inline that the factory holds new work and nothing was closed (%s)",
    (mode) => {
      expect(
        closePullRequestFailureOf(mode, {
          ok: false,
          reason: "conflict",
          conflict: "factory_held",
        }),
      ).toEqual({
        place: "inline",
        message:
          "更新の準備のため、今は PR を閉じられません。何も変えていません。しばらくしてからもう一度試してください。",
        reload: false,
      });
    },
  );

  test.each<[string, Failure, boolean]>([
    ["a refusal", { ok: false, reason: "conflict", conflict: "refused" }, true],
    ["an item that is gone", { ok: false, reason: "not_found" }, true],
    [
      "a pull request gh cannot close",
      { ok: false, reason: "close_failed" },
      false,
    ],
    [
      "a pull request gh did not finish closing",
      { ok: false, reason: "close_unconfirmed" },
      false,
    ],
    ["a lost connection", { ok: false, reason: "network" }, false],
    ["a failure of the server", { ok: false, reason: "server" }, false],
  ])("reads again after %s: %s", (_case, failure, reload) => {
    expect(closePullRequestFailureOf("retry", failure).reload).toBe(reload);
  });
});

describe("closePullRequestText for the cancel", () => {
  test("asks whether to close the pull request and cancel", () => {
    expect(closePullRequestText("cancel", 7).title).toBe(
      "PR を閉じて中止しますか",
    );
  });

  test("names the pull request, says that the item is canceled and that the pull request and the branch stay", () => {
    expect(closePullRequestText("cancel", 7).description).toBe(
      "PR #7 を閉じ、タスクを中止にします。閉じた PR とブランチは GitHub に残ります。",
    );
  });

  test("names the pull request without its number", () => {
    expect(closePullRequestText("cancel", null).description).toBe(
      "この PR を閉じ、タスクを中止にします。閉じた PR とブランチは GitHub に残ります。",
    );
  });

  test("names the button for closing and canceling", () => {
    expect(closePullRequestText("cancel", 7).submitLabel).toBe(
      "閉じて中止する",
    );
  });
});

describe("closePullRequestText for the retry button", () => {
  test("names the button for closing and starting over", () => {
    expect(closePullRequestText("retry", 7).submitLabel).toBe("閉じてやり直す");
  });
});

describe("closePullRequestFailureOf for the cancel", () => {
  test("says inline that the item cannot be canceled now", () => {
    expect(
      closePullRequestFailureOf("cancel", {
        ok: false,
        reason: "conflict",
        conflict: "refused",
      }),
    ).toEqual({
      place: "inline",
      message: "このタスクは、今は PR を閉じて中止にできません。",
      reload: true,
    });
  });

  test("tells with a toast that the pull request changed and asks to press 中止 again", () => {
    expect(
      closePullRequestFailureOf("cancel", {
        ok: false,
        reason: "conflict",
        conflict: "pr_changed",
      }),
    ).toEqual({
      place: "toast",
      message:
        "このタスクの PR は、確認したときから変わっています。何も閉じていません。「中止」を押し直して今の PR を確認してください。",
      reload: true,
    });
  });

  test("tells with a toast that the pull request was closed and the item follows", () => {
    expect(
      closePullRequestFailureOf("cancel", {
        ok: false,
        reason: "conflict",
        conflict: "closed_not_finished",
      }),
    ).toEqual({
      place: "toast",
      message:
        "PR は閉じましたが、タスクはまだ中止になっていません。タスクは次の確認で中止になります。閉じた理由は「状況」タブで選べます。",
      reload: true,
    });
  });

  test.each<[string, Failure, string]>([
    [
      "an item that is gone",
      { ok: false, reason: "not_found" },
      "このタスクは見つかりません。",
    ],
    [
      "a pull request that gh cannot close",
      { ok: false, reason: "close_failed" },
      "PR を閉じられませんでした。",
    ],
    [
      "a pull request that gh did not finish closing",
      { ok: false, reason: "close_unconfirmed" },
      "PR を閉じられたか確認できませんでした。GitHub で PR を確認してください。タスクは変えていません。",
    ],
  ])("says it inline for %s", (_case, failure, message) => {
    expect(closePullRequestFailureOf("cancel", failure)).toMatchObject({
      place: "inline",
      message,
    });
  });
});
