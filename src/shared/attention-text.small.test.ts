import { describe, expect, test } from "bun:test";

import {
  ATTENTION_CONDITIONS,
  type AttentionEntry,
  attentionText,
} from "@/shared/attention-text";

describe("attentionText", () => {
  test.each<[string, AttentionEntry, string, string]>([
    [
      "not logged in to claude",
      { key: "a", kind: "start_blocked", reason: "not_logged_in" },
      "claude にログインしてください",
      "自動進行が止まっています",
    ],
    [
      "claude login expired",
      { key: "a", kind: "start_blocked", reason: "login_expired" },
      "claude のログインの期限が切れました",
      "自動進行が止まっています",
    ],
    [
      "gh not logged in",
      { key: "a", kind: "start_blocked", reason: "gh_not_logged_in" },
      "gh にログインしてください",
      "自動進行が止まっています",
    ],
    [
      "gitleaks missing",
      { key: "a", kind: "start_blocked", reason: "leak_scanner_missing" },
      "gitleaks を入れてください",
      "自動進行が止まっています",
    ],
    [
      "full review backlog",
      {
        key: "a",
        kind: "review_backlog",
        inReviewCount: 3,
        awaitingInputCount: 0,
        gateReviewCount: 0,
      },
      "PR の確認待ちが 3 件あるため待っています",
      "PR を確認すると次の項目に着手します",
    ],
    [
      "full review backlog with a stop that waits for input",
      {
        key: "a",
        kind: "review_backlog",
        inReviewCount: 2,
        awaitingInputCount: 1,
        gateReviewCount: 0,
      },
      "PR の確認待ちが 2 件、入力待ちが 1 件あるため待っています",
      "PR を確認するか、入力待ちに答えると次の項目に着手します",
    ],
    [
      "full review backlog of stops only",
      {
        key: "a",
        kind: "review_backlog",
        inReviewCount: 0,
        awaitingInputCount: 3,
        gateReviewCount: 0,
      },
      "入力待ちが 3 件あるため待っています",
      "入力待ちに答えると次の項目に着手します",
    ],
    [
      "full review backlog of designs that wait for a check",
      {
        key: "a",
        kind: "review_backlog",
        inReviewCount: 0,
        awaitingInputCount: 0,
        gateReviewCount: 2,
      },
      "要件と設計の確認待ちが 2 件あるため待っています",
      "要件と設計を確認すると次の項目に着手します",
    ],
    [
      "full review backlog of the three things",
      {
        key: "a",
        kind: "review_backlog",
        inReviewCount: 1,
        awaitingInputCount: 1,
        gateReviewCount: 1,
      },
      "PR の確認待ちが 1 件、入力待ちが 1 件、要件と設計の確認待ちが 1 件あるため待っています",
      "PR を確認するか、入力待ちに答えるか、要件と設計を確認すると次の項目に着手します",
    ],
    [
      "nothing counted",
      {
        key: "a",
        kind: "review_backlog",
        inReviewCount: 0,
        awaitingInputCount: 0,
        gateReviewCount: 0,
      },
      "PR の確認待ちが 0 件あるため待っています",
      "PR を確認すると次の項目に着手します",
    ],
    [
      "a stop that waits for input",
      {
        key: "input:a",
        kind: "input_needed",
        workItemId: "w",
        title: "ログインを直す",
      },
      "作業が止まり入力を待っています",
      "ログインを直す",
    ],
    [
      "workflow changes to check",
      {
        key: "a",
        kind: "decision_needed",
        reason: "ci_files_changed",
        workItemId: "w",
        title: "ログインを直す",
      },
      "ワークフローの変更を確かめてください",
      "ログインを直す",
    ],
    [
      "a design to check",
      {
        key: "a",
        kind: "decision_needed",
        reason: "design_review",
        workItemId: "w",
        title: "ログインを直す",
      },
      "設計の確認を待っています",
      "ログインを直す",
    ],
    [
      "repeated failure",
      {
        key: "a",
        kind: "repeated_failure",
        failureKind: "checks_failed",
        stopped: false,
        workItemId: "w",
        title: "ログインを直す",
      },
      "直近 2 回の実行が同じ理由で失敗しました",
      "検証が通りませんでした",
    ],
    [
      "repeated stops that wait for input",
      {
        key: "a",
        kind: "repeated_failure",
        failureKind: "checks_failed",
        stopped: true,
        workItemId: "w",
        title: "ログインを直す",
      },
      "直近 2 回の実行が同じ理由で止まりました",
      "検証が通りませんでした",
    ],
    [
      "a change request that could not be applied",
      {
        key: "a",
        kind: "change_request_failed",
        failureKind: "branch_diverged",
        workItemId: "w",
        title: "ログインを直す",
      },
      "修正依頼に対応できませんでした",
      "ログインを直す",
    ],
    [
      "a change request that was answered without a commit",
      {
        key: "a",
        kind: "change_request_answered",
        workItemId: "w",
        title: "ログインを直す",
      },
      "修正依頼に答えました",
      "ログインを直す",
    ],
    [
      "a change request that was declined",
      {
        key: "a",
        kind: "change_request_declined",
        workItemId: "w",
        title: "ログインを直す",
      },
      "修正依頼を見送りました",
      "ログインを直す",
    ],
    [
      "a pause of the receipt of GitHub comments",
      {
        key: "a",
        kind: "comment_intake_paused",
        workItemId: "w",
        title: "ログインを直す",
      },
      "コメントの受け取りと衝突の自動の解消を止めました",
      "ログインを直す",
    ],
    [
      "a reply to GitHub that was held",
      {
        key: "a",
        kind: "reply_held",
        workItemId: "w",
        title: "ログインを直す",
      },
      "GitHub への返信を止めました",
      "ログインを直す",
    ],
    [
      "a pull request that conflicts with the default branch",
      {
        key: "a",
        kind: "pull_request_conflicting",
        workItemId: "w",
        title: "ログインを直す",
      },
      "PR が既定のブランチと衝突しています",
      "ログインを直す",
    ],
    [
      "an investigation that waits for the result to be confirmed",
      {
        key: "a",
        kind: "investigation_reported",
        workItemId: "w",
        title: "ビルドが遅い理由",
      },
      "調査の結果が出ました",
      "ビルドが遅い理由",
    ],
    [
      "a review that waits for the result to be confirmed",
      {
        key: "a",
        kind: "review_reported",
        workItemId: "w",
        title: "acme/blog#31 のレビュー",
      },
      "レビューの結果が出ました",
      "acme/blog#31 のレビュー",
    ],
    [
      "an Issue whose body was edited",
      {
        key: "a",
        kind: "issue_changed",
        workItemId: "w",
        title: "検索を足す",
        bodyEdited: true,
        newComments: 0,
      },
      "元の Issue の本文が編集されました",
      "検索を足す",
    ],
    [
      "an Issue that has new comments",
      {
        key: "a",
        kind: "issue_changed",
        workItemId: "w",
        title: "検索を足す",
        bodyEdited: false,
        newComments: 2,
      },
      "元の Issue に新しいコメントが 2 件あります",
      "検索を足す",
    ],
    [
      "an Issue whose body was edited and that has new comments",
      {
        key: "a",
        kind: "issue_changed",
        workItemId: "w",
        title: "検索を足す",
        bodyEdited: true,
        newComments: 2,
      },
      "元の Issue の本文が編集され、新しいコメントが 2 件あります",
      "検索を足す",
    ],
    [
      "a failed CI after the merge",
      {
        key: "a",
        kind: "post_merge_problem",
        workItemId: "w",
        title: "検索を足す",
        problem: "ci_failed",
      },
      "マージの後の CI が失敗しました",
      "検索を足す",
    ],
    [
      "a merge that was reverted",
      {
        key: "a",
        kind: "post_merge_problem",
        workItemId: "w",
        title: "検索を足す",
        problem: "reverted",
      },
      "マージが revert されました",
      "検索を足す",
    ],
    [
      "a merge whose CI failed and that was reverted",
      {
        key: "a",
        kind: "post_merge_problem",
        workItemId: "w",
        title: "検索を足す",
        problem: "both",
      },
      "マージの後の CI が失敗し、マージが revert されました",
      "検索を足す",
    ],
  ])("tells the entry (%s)", (_case, entry, title, body) => {
    expect(attentionText(entry)).toEqual({ title, body });
  });
});

describe("ATTENTION_CONDITIONS", () => {
  test("tells that the pause stops the receipt of comments and the automatic resolution", () => {
    expect(ATTENTION_CONDITIONS.comment_intake_paused).toBe(
      "人の依頼を挟まない実行が続いて、コメントの受け取りと衝突の自動の解消を止めたとき",
    );
  });

  test("tells in the condition that the stops that wait for input and the designs that wait for a check count in the backlog", () => {
    expect(ATTENTION_CONDITIONS.review_backlog).toBe(
      "PR の確認待ちと入力待ちと、要件と設計の確認待ちが上限に達して着手を控えているとき",
    );
  });

  test("tells in the condition that an item stopped and waits for input", () => {
    expect(ATTENTION_CONDITIONS.input_needed).toBe(
      "作業が行き詰まって入力待ちになったとき",
    );
  });

  test("tells in the condition that the Issue changed after the item was added", () => {
    expect(ATTENTION_CONDITIONS.issue_changed).toBe(
      "足した項目の元の Issue で、本文が編集されたか、新しいコメントが付いたとき",
    );
  });

  test("lists a condition for each kind of attention, in the order the server collects them", () => {
    expect(Object.keys(ATTENTION_CONDITIONS)).toEqual([
      "start_blocked",
      "review_backlog",
      "decision_needed",
      "input_needed",
      "repeated_failure",
      "change_request_failed",
      "change_request_answered",
      "change_request_declined",
      "comment_intake_paused",
      "reply_held",
      "pull_request_conflicting",
      "investigation_reported",
      "review_reported",
      "post_merge_problem",
      "issue_changed",
    ]);
  });
});
