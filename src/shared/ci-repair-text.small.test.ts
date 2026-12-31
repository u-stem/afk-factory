import { describe, expect, test } from "bun:test";

import {
  combinations,
  expectForEvery,
} from "@tools/test-support/property.test-support";

import {
  CI_FAILURE_CAUSES,
  CI_REPAIR_REASONS,
  CI_REPAIR_STATES,
  ciRepairActor,
} from "@/server/domain/ci-repair";
import type { CiRepair, PullRequestWait } from "@/shared/api-types";
import {
  ciFailedAttentionTitle,
  ciRepairNotice,
} from "@/shared/ci-repair-text";
import { flawOf } from "@/shared/text-flaw.test-support";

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
      "PR の CI が失敗しています",
      "原因を調べています。",
    ],
    [
      "a failure that waits",
      { reason: "review_pending" },
      "PR の CI が失敗しています",
      "PR のレビューの指摘の扱いが決まったら、原因を調べます。",
    ],
    [
      "a review that a person has to send",
      { reason: "review_unsent" },
      "PR の CI が失敗しています",
      "GitHub に送っていないレビューが残っていたので、まだ原因を調べていません。そのレビューが GitHub に残っていれば、送信するか破棄してください。",
    ],
    [
      "a review that a person has to move on",
      { reason: "review_needs_person" },
      "PR の CI が失敗しています",
      "あなたの操作を待つレビューがあったので、まだ原因を調べていません。まだ操作を待っていれば、レビューのタスクを開いて操作してください。",
    ],
    [
      "a conflict that a person has to resolve",
      { reason: "conflict_needs_person" },
      "PR の CI が失敗しています",
      "自動では解消されない PR の衝突があったので、まだ原因を調べていません。自動では解消されない衝突が残っていれば、解消してください。",
    ],
    [
      "a pull request that the factory does not look into",
      { reason: "head_unverified" },
      "PR の CI が失敗しています",
      "先頭がファクトリーの push したコミットだと確認できないので、原因を調べません。修正も CI の再実行も進んでいなければ、GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。",
    ],
    [
      "a pull request of the setup, which takes no change requests",
      { reason: "setup_item" },
      "PR の CI が失敗しています",
      "初期設定の PR なので、ファクトリーは原因を調べません。CI の再実行が進んでいなければ、GitHub で CI の結果を確認し、PR のブランチを直して push するか、CI を再実行してください。",
    ],
    [
      "a cause that the factory does not fix",
      {
        state: "gave_up",
        cause: "pull_request",
        reason: "repair_unsupported",
      },
      "PR の CI が失敗しています",
      "この PR の変更が原因です。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。",
    ],
    [
      "a cause that could not be decided",
      {
        state: "gave_up",
        cause: "undecided",
        reason: "materials_unreadable",
      },
      "PR の CI が失敗しています",
      "原因を調べるためのログか差分を読めませんでした。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。",
    ],
    [
      "a rerun that goes on",
      { state: "rerun", cause: "unrelated", rerun: true },
      "失敗した CI を再実行しています",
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
      "PR の CI が失敗しています",
      "PR と関わらない失敗とみて CI を一度再実行しましたが、また失敗しました。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。",
    ],
    ...(
      [
        ["cause_undecided", "原因を決められませんでした。"],
        [
          "materials_unreadable",
          "原因を調べるためのログか差分を読めませんでした。",
        ],
        [
          "diagnosis_failed",
          "原因を調べるエージェントが答えを出せませんでした。",
        ],
      ] as const
    ).map(([reason, why]): [string, Partial<CiRepair>, string, string] => [
      `a rerun that failed again without a cause: ${reason}`,
      { state: "gave_up", cause: "undecided", reason, rerun: true },
      "PR の CI が失敗しています",
      `${why}ファクトリーが CI を一度再実行しました。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。`,
    ]),
    [
      "a rerun that failed again and is looked into",
      { rerun: true },
      "PR の CI が失敗しています",
      "原因を調べています。ファクトリーが CI を一度再実行しました。",
    ],
    [
      "a rerun that failed again and is not looked into",
      { reason: "auto_run_off", rerun: true },
      "PR の CI が失敗しています",
      "自動進行が無効だったので、まだ原因を調べていません。ファクトリーが CI を一度再実行しました。自動進行が無効のままで修正も進んでいなければ、自動進行を有効にするか、修正を依頼してください。",
    ],
    [
      "a rerun that GitHub refused",
      {
        state: "gave_up",
        cause: "unrelated",
        reason: "rerun_refused",
      },
      "PR の CI が失敗しています",
      "PR と関わらない失敗ですが、GitHub が CI の再実行を受け付けませんでした。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。gh のログインに、Actions への書き込みの権限があるかも確認してください。",
    ],
    [
      "a failure that passed after the rerun",
      { state: "recovered", cause: "unrelated", rerun: true },
      "失敗した CI は、その後に通りました",
      "この PR の変更とは関わらない失敗です。ファクトリーが CI を一度再実行しました。",
    ],
    [
      "a failure that passed after the rerun failed again",
      {
        state: "recovered",
        cause: "unrelated",
        reason: "rerun_failed",
        rerun: true,
      },
      "失敗した CI は、その後に通りました",
      "PR と関わらない失敗とみて CI を一度再実行しましたが、また失敗しました。",
    ],
    [
      "a failure that passed after GitHub refused the rerun",
      {
        state: "recovered",
        cause: "unrelated",
        reason: "rerun_refused",
      },
      "失敗した CI は、その後に通りました",
      "PR と関わらない失敗ですが、GitHub が CI の再実行を受け付けませんでした。",
    ],
    [
      "a head that changed after the rerun did not appear",
      {
        state: "superseded",
        cause: "unrelated",
        reason: "rerun_missing",
      },
      "CI が失敗した後に、PR の先頭が替わりました",
      "PR と関わらない失敗とみて CI の再実行を依頼しましたが、開始を確認できませんでした。",
    ],
    [
      "a head that changed after the rerun",
      { state: "superseded", cause: "unrelated", rerun: true },
      "CI が失敗した後に、PR の先頭が替わりました",
      "この PR の変更とは関わらない失敗です。ファクトリーが CI を一度再実行しました。",
    ],
    [
      "a head that failed again after the rerun passed, and changed",
      { state: "superseded", reason: "review_pending", rerun: true },
      "CI が失敗した後に、PR の先頭が替わりました",
      "また失敗した後の原因は調べていません。ファクトリーが CI を一度再実行しました。",
    ],
    [
      "a rerun that failed again, and passed before it was looked into",
      { state: "recovered", reason: "auto_run_off", rerun: true },
      "失敗した CI は、その後に通りました",
      "また失敗した後の原因は調べていません。ファクトリーが CI を一度再実行しました。",
    ],
    [
      "a fix that goes on",
      { state: "fixing", cause: "pull_request" },
      "CI の失敗を直しています",
      "この PR の変更が原因です。",
    ],
    [
      "a fix that merges the default branch",
      { state: "fixing", cause: "base_combination" },
      "CI の失敗を直しています",
      "既定のブランチの新しい変更との組み合わせが原因です。この失敗を直すときは、ファクトリーが既定のブランチも取り込みます。",
    ],
    [
      "a pushed fix that merged the default branch, after a rerun",
      { state: "pushed", cause: "base_combination", rerun: true },
      "CI の失敗を直して push しました",
      "既定のブランチの新しい変更との組み合わせが原因です。ファクトリーが CI を一度再実行しました。ファクトリーが既定のブランチを取り込んで直しました。",
    ],
    [
      "a fix that pushed nothing",
      {
        state: "gave_up",
        cause: "base_combination",
        reason: "fix_not_pushed",
      },
      "PR の CI が失敗しています",
      "既定のブランチの新しい変更との組み合わせが原因です。ファクトリーが CI の修正を始めましたが、何も push せずに終わりました。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。",
    ],
    [
      "a failure that passed after the fix was withdrawn",
      { state: "recovered", cause: "pull_request", reason: "fix_withdrawn" },
      "失敗した CI は、その後に通りました",
      "この PR の変更が原因です。CI の修正の依頼が、始まる前に取り消されました。",
    ],
    [
      "a run that declined only the fix",
      { state: "superseded", cause: "pull_request" },
      "CI が失敗した後に、PR の先頭が替わりました",
      "この PR の変更が原因です。ファクトリーは CI の修正を見送り、一緒に依頼されたほかの変更を push しました。",
    ],
    [
      "a cause that an earlier version did not fix",
      {
        state: "superseded",
        cause: "base_combination",
        reason: "repair_unsupported",
      },
      "CI が失敗した後に、PR の先頭が替わりました",
      "既定のブランチの新しい変更との組み合わせが原因です。",
    ],
    [
      "a failure that passed later",
      { state: "recovered", reason: "auto_run_off" },
      "失敗した CI は、その後に通りました",
      "原因は調べていません。",
    ],
    [
      "a head that changed",
      { state: "superseded", cause: "unrelated" },
      "CI が失敗した後に、PR の先頭が替わりました",
      "この PR の変更とは関わらない失敗です。",
    ],
  ])("tells %s", (_name, change, title, detail) => {
    expect(noticeOf(change)).toEqual({
      title,
      detail: `先頭のコミットは abcdef0 です。${detail}`,
      earlier: [],
    });
  });

  test.each(CI_REPAIR_REASONS.map((reason) => [reason] as const))(
    "tells what to do before the factory starts only when a person has to act: %s",
    (reason) => {
      const detail = noticeOf({ reason })?.detail ?? "";

      // 理由は解けた後も残るので、済ませた人には求めない、条件の形で言う。
      expect(
        /(?:いなければ|残っていれば|待っていれば)、[^。]*してください。$/.test(
          detail,
        ),
      ).toBe(ciRepairActor({ state: "detected", reason }) === "person");
    },
  );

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
    expect(detailWith("ci_failed")).toEndWith("CI を再実行してください。");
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
        text: "CI が失敗した後に、PR の先頭が替わりました。原因は調べていません。",
      },
    ]);
  });

  test("tells only what to do for a failure given up without a known reason", () => {
    expect(noticeOf({ state: "gave_up" })?.detail).toBe(
      "先頭のコミットは abcdef0 です。GitHub で CI の結果を確認し、修正を依頼するか、CI を再実行してください。",
    );
  });
});

describe("ciFailedAttentionTitle", () => {
  test("tells the reason after the failure", () => {
    expect(
      ciFailedAttentionTitle({ cause: null, reason: "auto_run_off" }),
    ).toBe(
      "PR の CI が失敗しています。自動進行が無効だったので、まだ原因を調べていません",
    );
  });

  test("tells only the failure without a reason", () => {
    expect(ciFailedAttentionTitle({ cause: null, reason: null })).toBe(
      "PR の CI が失敗しています",
    );
  });
});

describe("the texts of every CI failure", () => {
  const FAILURES = combinations({
    state: CI_REPAIR_STATES,
    cause: [null, ...CI_FAILURE_CAUSES],
    reason: [null, ...CI_REPAIR_REASONS],
    rerun: [false, true],
    // 人に渡した失敗の CI が、動き直しているか。
    runsAgain: [false, true],
  });

  test("explain the failure in whole sentences", () => {
    expectForEvery(FAILURES, ({ runsAgain, ...failure }) => {
      const repair = { ...REPAIR, ...failure };
      const notice = ciRepairNotice({
        ciRepairs: [repair, repair],
        pullRequestWait: runsAgain ? { reason: "ci_repairing" } : null,
      });
      if (notice === undefined) return "no notice";
      const details = [
        notice.detail,
        ...notice.earlier.map(({ text }) => text),
      ];
      return (
        [notice.title, ...details].map(flawOf).find(Boolean) ??
        details.find((detail) => !detail.endsWith("。"))
      );
    });
  });
});
