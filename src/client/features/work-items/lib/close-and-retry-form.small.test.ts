import { describe, expect, test } from "bun:test";

import type { CloseAndRetryResult } from "@/client/features/work-items/api/work-items-api";
import {
  closeAndRetryFailureOf,
  closeAndRetryText,
} from "@/client/features/work-items/lib/close-and-retry-form";

type Failure = Exclude<CloseAndRetryResult, { readonly ok: true }>;

describe("closeAndRetryText", () => {
  test("asks whether to close the pull request", () => {
    expect(closeAndRetryText(7).title).toBe("PR を閉じてやり直しますか");
  });

  test("names the pull request and says that the pull request and the branch stay", () => {
    expect(closeAndRetryText(7).description).toBe(
      "PR #7 を閉じ、新しいブランチで最初から作り直します。閉じた PR とブランチは、GitHub に残ります。",
    );
  });
});

describe("closeAndRetryText without a number", () => {
  test("names the pull request without its number", () => {
    expect(closeAndRetryText(null).description).toBe(
      "この PR を閉じ、新しいブランチで最初から作り直します。閉じた PR とブランチは、GitHub に残ります。",
    );
  });
});

describe("closeAndRetryFailureOf", () => {
  test.each<[string, Failure, string]>([
    [
      "an item that cannot be closed or a pull request that ended",
      { ok: false, reason: "conflict", stoppedAfterClose: false },
      "この項目は今、PR を閉じてやり直せません。",
    ],
    [
      "an item that is gone",
      { ok: false, reason: "not_found" },
      "この項目は見つかりません。",
    ],
    [
      "a pull request that gh cannot close",
      { ok: false, reason: "close_failed" },
      "PR を閉じられませんでした。",
    ],
  ])("says it inline for %s", (_case, failure, message) => {
    expect(closeAndRetryFailureOf(failure)).toMatchObject({
      place: "inline",
      message,
    });
  });

  test.each<[string, Failure]>([
    ["a lost connection", { ok: false, reason: "network" }],
    ["a failure of the server", { ok: false, reason: "server" }],
  ])("says it inline for %s", (_case, failure) => {
    expect(closeAndRetryFailureOf(failure).place).toBe("inline");
  });

  test("tells with a toast that the pull request was closed but the retry did not follow", () => {
    expect(
      closeAndRetryFailureOf({
        ok: false,
        reason: "conflict",
        stoppedAfterClose: true,
      }),
    ).toEqual({
      place: "toast",
      message:
        "PR は閉じましたが、やり直せませんでした。「やり直す」で、もう一度お試しください。",
      reload: true,
    });
  });

  test.each<[string, Failure, boolean]>([
    [
      "a refusal",
      { ok: false, reason: "conflict", stoppedAfterClose: false },
      true,
    ],
    ["an item that is gone", { ok: false, reason: "not_found" }, true],
    [
      "a pull request gh cannot close",
      { ok: false, reason: "close_failed" },
      false,
    ],
    ["a lost connection", { ok: false, reason: "network" }, false],
    ["a failure of the server", { ok: false, reason: "server" }, false],
  ])("reads again after %s: %s", (_case, failure, reload) => {
    expect(closeAndRetryFailureOf(failure).reload).toBe(reload);
  });
});
