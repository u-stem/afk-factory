import { describe, expect, test } from "bun:test";

import type { CiRepair, PullRequestWait } from "@/shared/api-types";
import {
  ciFailedAttentionTitle,
  ciRepairNotice,
} from "@/shared/ci-repair-text";

const REPAIR: CiRepair = {
  headSha: "abcdef0123456789",
  state: "detected",
  cause: null,
  reason: null,
  rerun: false,
};

function noticeOf(change: Partial<CiRepair>) {
  return ciRepairNotice({ ciRepairs: [{ ...REPAIR, ...change }] });
}

describe("ciRepairNotice", () => {
  test("shows nothing without a failure", () => {
    expect(ciRepairNotice({ ciRepairs: [] })).toBeUndefined();
  });

  test.each<[string, Partial<CiRepair>, string, string]>([
    [
      "a failure that is looked into",
      {},
      "PR の CI が落ちています",
      "原因を調べています。",
    ],
    [
      "a failure that waits",
      { reason: "review_pending" },
      "PR の CI が落ちています",
      "PR のレビューの指摘の扱いが決まったら、原因を調べます。",
    ],
    [
      "a review that a person has to send",
      { reason: "review_unsent" },
      "PR の CI が落ちています",
      "GitHub に送っていないレビューが残っていたので、まだ原因を調べていません。",
    ],
    [
      "a conflict that a person has to resolve",
      { reason: "conflict_needs_person" },
      "PR の CI が落ちています",
      "自動では解消されない PR の衝突があったので、まだ原因を調べていません。",
    ],
    [
      "a cause that the factory does not fix",
      {
        state: "gave_up",
        cause: "pull_request",
        reason: "repair_unsupported",
      },
      "PR の CI が落ちています",
      "この PR の変更が原因です。GitHub で CI の結果を確かめ、修正を頼むか、CI を流し直してください。",
    ],
    [
      "a cause that could not be decided",
      {
        state: "gave_up",
        cause: "undecided",
        reason: "materials_unreadable",
      },
      "PR の CI が落ちています",
      "原因を調べるためのログか差分を読めませんでした。GitHub で CI の結果を確かめ、修正を頼むか、CI を流し直してください。",
    ],
    [
      "a rerun that goes on",
      { state: "rerun", cause: "unrelated", rerun: true },
      "落ちた CI を流し直しています",
      "この PR の変更とは関わらない失敗です。",
    ],
    [
      "a rerun that failed again",
      {
        state: "gave_up",
        cause: "unrelated",
        reason: "rerun_failed",
        rerun: true,
      },
      "PR の CI が落ちています",
      "PR と関わらない失敗とみて CI を一度流し直しましたが、また落ちました。GitHub で CI の結果を確かめ、修正を頼むか、CI を流し直してください。",
    ],
    [
      "a rerun that GitHub refused",
      {
        state: "gave_up",
        cause: "unrelated",
        reason: "rerun_refused",
        rerun: true,
      },
      "PR の CI が落ちています",
      "PR と関わらない失敗ですが、GitHub が CI の流し直しを受け付けませんでした。GitHub で CI の結果を確かめ、修正を頼むか、CI を流し直してください。gh のログインに、Actions への書き込みの権限があるかも確かめてください。",
    ],
    [
      "a failure that passed after the rerun",
      { state: "recovered", cause: "unrelated", rerun: true },
      "落ちた CI は、その後に通りました",
      "この PR の変更とは関わらない失敗です。ファクトリーが CI を一度流し直しました。",
    ],
    [
      "a failure that passed after the rerun failed again",
      {
        state: "recovered",
        cause: "unrelated",
        reason: "rerun_failed",
        rerun: true,
      },
      "落ちた CI は、その後に通りました",
      "PR と関わらない失敗とみて CI を一度流し直しましたが、また落ちました。",
    ],
    [
      "a failure that passed after GitHub refused the rerun",
      {
        state: "recovered",
        cause: "unrelated",
        reason: "rerun_refused",
        rerun: true,
      },
      "落ちた CI は、その後に通りました",
      "PR と関わらない失敗ですが、GitHub が CI の流し直しを受け付けませんでした。",
    ],
    [
      "a head that changed after the rerun did not appear",
      {
        state: "superseded",
        cause: "unrelated",
        reason: "rerun_missing",
        rerun: true,
      },
      "CI が落ちた後に、PR の先頭が替わりました",
      "PR と関わらない失敗とみて CI の流し直しを頼みましたが、始まったことを確かめられませんでした。",
    ],
    [
      "a head that changed after the rerun",
      { state: "superseded", cause: "unrelated", rerun: true },
      "CI が落ちた後に、PR の先頭が替わりました",
      "この PR の変更とは関わらない失敗です。ファクトリーが CI を一度流し直しました。",
    ],
    [
      "a head that failed again after the rerun passed, and changed",
      { state: "superseded", reason: "review_pending", rerun: true },
      "CI が落ちた後に、PR の先頭が替わりました",
      "原因は調べていません。ファクトリーが CI を一度流し直しました。",
    ],
    [
      "a failure that passed later",
      { state: "recovered", reason: "auto_run_off" },
      "落ちた CI は、その後に通りました",
      "原因は調べていません。",
    ],
    [
      "a head that changed",
      { state: "superseded", cause: "unrelated" },
      "CI が落ちた後に、PR の先頭が替わりました",
      "この PR の変更とは関わらない失敗です。",
    ],
  ])("tells %s", (_name, change, title, detail) => {
    expect(noticeOf(change)).toEqual({
      title,
      detail: `先頭のコミットは abcdef0 です。${detail}`,
      earlier: [],
    });
  });

  test("does not ask to rerun the CI while it runs again", () => {
    const ciRepairs = [
      {
        ...REPAIR,
        state: "gave_up",
        cause: "pull_request",
        reason: "repair_unsupported",
      },
    ] as const;
    const detailWith = (reason: PullRequestWait["reason"]) =>
      ciRepairNotice({ ciRepairs, pullRequestWait: { reason } })?.detail;

    expect(detailWith("ci_repairing")).toBe(
      "先頭のコミットは abcdef0 です。この PR の変更が原因です。CI が動き直したので、結果を待っています。",
    );
    expect(detailWith("ci_failed")).toEndWith("CI を流し直してください。");
  });

  test("lists the failures of the earlier heads in order", () => {
    const notice = ciRepairNotice({
      ciRepairs: [
        REPAIR,
        { ...REPAIR, headSha: "1111111222", state: "superseded" },
      ],
    });

    expect(notice?.earlier).toEqual([
      {
        head: "1111111",
        text: "CI が落ちた後に、PR の先頭が替わりました。原因は調べていません。",
      },
    ]);
  });

  test("tells only what to do for a failure given up without a known reason", () => {
    expect(noticeOf({ state: "gave_up" })?.detail).toBe(
      "先頭のコミットは abcdef0 です。GitHub で CI の結果を確かめ、修正を頼むか、CI を流し直してください。",
    );
  });
});

describe("ciFailedAttentionTitle", () => {
  test("tells the reason after the failure", () => {
    expect(
      ciFailedAttentionTitle({ cause: null, reason: "auto_run_off" }),
    ).toBe(
      "PR の CI が落ちています。自動進行が切れていたので、まだ原因を調べていません",
    );
  });

  test("tells only the failure without a reason", () => {
    expect(ciFailedAttentionTitle({ cause: null, reason: null })).toBe(
      "PR の CI が落ちています",
    );
  });
});
