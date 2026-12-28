import { describe, expect, test } from "bun:test";

import {
  ATTENTION_CONDITIONS,
  type AttentionEntry,
  attentionItem,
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
      "betterleaks missing",
      { key: "a", kind: "start_blocked", reason: "leak_scanner_missing" },
      "betterleaks を入れてください",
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
      "PR の確認待ちが3件あるため待っています",
      "PR を確認すると次のタスクに着手します",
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
      "PR の確認待ちが2件、入力待ちが1件あるため待っています",
      "PR を確認するか、入力待ちに答えると次のタスクに着手します",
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
      "入力待ちが3件あるため待っています",
      "入力待ちに答えると次のタスクに着手します",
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
      "要件と設計の確認待ちが2件あるため待っています",
      "要件と設計を確認すると次のタスクに着手します",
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
      "PR の確認待ちが1件、入力待ちが1件、要件と設計の確認待ちが1件あるため待っています",
      "PR を確認するか、入力待ちに答えるか、要件と設計を確認すると次のタスクに着手します",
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
      "PR の確認待ちが0件あるため待っています",
      "PR を確認すると次のタスクに着手します",
    ],
    [
      "a stop that waits for input",
      {
        key: "input:a",
        kind: "input_needed",
        workItemId: "w",
        workItemNumber: 1,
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
        workItemNumber: 1,
        title: "ログインを直す",
      },
      "ワークフローの変更を確かめてください",
      "ログインを直す",
    ],
    [
      "a run that the factory gave up resuming",
      {
        key: "a",
        kind: "decision_needed",
        reason: "factory_stopped",
        workItemId: "w",
        workItemNumber: 1,
        title: "ログインを直す",
      },
      "自動では再開しませんでした",
      "ログインを直す",
    ],
    [
      "a design to check",
      {
        key: "a",
        kind: "decision_needed",
        reason: "design_review",
        workItemId: "w",
        workItemNumber: 1,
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
        workItemNumber: 1,
        title: "ログインを直す",
      },
      "直近2回の実行が同じ理由で失敗しました",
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
        workItemNumber: 1,
        title: "ログインを直す",
      },
      "直近2回の実行が同じ理由で止まりました",
      "検証が通りませんでした",
    ],
    [
      "a change request that could not be applied",
      {
        key: "a",
        kind: "change_request_failed",
        failureKind: "branch_diverged",
        workItemId: "w",
        workItemNumber: 1,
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
        workItemNumber: 1,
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
        workItemNumber: 1,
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
        workItemNumber: 1,
        title: "ログインを直す",
      },
      "コメントの受け取りと、衝突と落ちた CI の自動の修正を止めました",
      "ログインを直す",
    ],
    [
      "a reply to GitHub that was held",
      {
        key: "a",
        kind: "reply_held",
        workItemId: "w",
        workItemNumber: 1,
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
        workItemNumber: 1,
        title: "ログインを直す",
      },
      "PR が既定のブランチと衝突しています",
      "ログインを直す",
    ],
    [
      "a pull request whose CI failed",
      {
        key: "a",
        kind: "pull_request_ci_failed",
        workItemId: "w",
        workItemNumber: 1,
        title: "ログインを直す",
        cause: "pull_request",
        reason: "repair_unsupported",
      },
      "PR の CI が落ちています。この PR の変更が原因です",
      "ログインを直す",
    ],
    [
      "an investigation that waits for the result to be confirmed",
      {
        key: "a",
        kind: "investigation_reported",
        workItemId: "w",
        workItemNumber: 1,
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
        workItemNumber: 1,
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
        workItemNumber: 1,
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
        workItemNumber: 1,
        title: "検索を足す",
        bodyEdited: false,
        newComments: 2,
      },
      "元の Issue に新しいコメントが2件あります",
      "検索を足す",
    ],
    [
      "an Issue whose body was edited and that has new comments",
      {
        key: "a",
        kind: "issue_changed",
        workItemId: "w",
        workItemNumber: 1,
        title: "検索を足す",
        bodyEdited: true,
        newComments: 2,
      },
      "元の Issue の本文が編集され、新しいコメントが2件あります",
      "検索を足す",
    ],
    [
      "a failed CI after the merge",
      {
        key: "a",
        kind: "post_merge_problem",
        workItemId: "w",
        workItemNumber: 1,
        title: "検索を足す",
        problem: "ci_failed",
      },
      "マージの後の CI が失敗しました",
      "検索を足す",
    ],
    [
      "a scheduled check whose command changed",
      {
        key: "a",
        kind: "scheduled_check_stopped",
        reason: "command_changed",
        productId: "p",
        repository: "acme/web",
        name: "依存の脆弱性",
      },
      "定期の確認のコマンドが変わったので、認めるまで流れません",
      "依存の脆弱性（acme/web）",
    ],
    [
      "a scheduled check whose config file is wrong",
      {
        key: "a",
        kind: "scheduled_check_stopped",
        reason: "config_invalid",
        productId: "p",
        repository: "acme/web",
        name: "依存の脆弱性",
      },
      "設定のファイルの形が正しくないので、定期の確認が流れません",
      "依存の脆弱性（acme/web）",
    ],
    [
      "a scheduled check that cannot run",
      {
        key: "a",
        kind: "scheduled_check_stopped",
        reason: "cannot_run",
        productId: "p",
        repository: "acme/web",
        name: "依存の脆弱性",
      },
      "定期の確認を動かせませんでした",
      "依存の脆弱性（acme/web）",
    ],
    [
      "a scheduled check that stays unverified",
      {
        key: "a",
        kind: "scheduled_check_stopped",
        reason: "unverified",
        productId: "p",
        repository: "acme/web",
        name: "依存の脆弱性",
      },
      "定期の確認が、つながらないなどで確かめられていません",
      "依存の脆弱性（acme/web）",
    ],
  ])("tells the entry (%s)", (_case, entry, title, body) => {
    expect(attentionText(entry)).toEqual({ title, body });
  });
});

describe("ATTENTION_CONDITIONS", () => {
  test("tells that the pause stops the receipt of comments and the automatic resolution", () => {
    expect(ATTENTION_CONDITIONS.comment_intake_paused).toBe(
      "人の依頼を挟まない実行が続いて、コメントの受け取りと、衝突と落ちた CI の自動の修正を止めたとき",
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
      "足したタスクの元の Issue で、本文が編集されたか、新しいコメントが付いたとき",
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
      "pull_request_ci_failed",
      "investigation_reported",
      "review_reported",
      "scheduled_check_stopped",
      "phone_registered",
      "internal_error_surge",
      "post_merge_problem",
      "issue_changed",
    ]);
  });
});

describe("attentionItem", () => {
  const item = {
    workItemId: "0192ce07-0000-7000-8000-000000000016",
    title: "ログインを直す",
    workItemNumber: 16,
  };

  test("tells the item of a turn of the person on an item", () => {
    expect(
      attentionItem({ key: "input:1", kind: "input_needed", ...item }),
    ).toEqual({ number: 16, title: "ログインを直す" });
  });

  test("does not tell an item for a repeated failure", () => {
    expect(
      attentionItem({
        key: "failures:1",
        kind: "repeated_failure",
        failureKind: "time_exceeded",
        stopped: false,
        ...item,
      }),
    ).toBeUndefined();
  });

  test("does not tell an item for a turn of the person on the factory", () => {
    expect(
      attentionItem({
        key: "idle:gh_not_logged_in",
        kind: "start_blocked",
        reason: "gh_not_logged_in",
      }),
    ).toBeUndefined();
  });
});
