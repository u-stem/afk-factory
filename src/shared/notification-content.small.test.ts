import { describe, expect, test } from "bun:test";

import { STATS_TAB_PATHS } from "@/client/lib/stats-path";
import type { AttentionEntry } from "@/shared/attention-text";
import { formatDateTime } from "@/shared/date-format";
import {
  enabledNotificationContent,
  notificationContent,
  phoneNotificationContent,
} from "@/shared/notification-content";
import { FAILURE_TEXTS } from "@/shared/run-failure-text";
import { scheduledCheckPath } from "@/shared/scheduled-check-path";

describe("notificationContent", () => {
  test.each([
    ["not_logged_in", "claude にログインしてください", "/settings/work"],
    ["login_expired", "claude のログインの期限が切れました", "/settings/work"],
    [
      "codex_not_logged_in",
      "codex のログインを確認してください",
      "/settings/work",
    ],
    ["gh_not_logged_in", "gh にログインしてください", "/"],
    ["leak_scanner_missing", "betterleaks を入れてください", "/"],
    ["gh_missing", "gh が見つかりません", "/"],
    ["gh_unexpected", "GitHub の応答を読み取れませんでした", "/"],
    [
      "gh_token_rejected",
      "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした",
      "/",
    ],
  ] as const)(
    "tells a blocked start with the sentence of the status line and what stops (%s)",
    (reason, title, url) => {
      const entry: AttentionEntry = {
        key: `idle:${reason}`,
        kind: "start_blocked",
        reason,
      };

      expect(notificationContent(entry)).toEqual({
        title,
        body: "自動進行が止まっています",
        tag: `idle:${reason}`,
        url,
      });
    },
  );

  test("tells a full review backlog", () => {
    const entry: AttentionEntry = {
      key: "idle:review_backlog",
      kind: "review_backlog",
      inReviewCount: 3,
      awaitingInputCount: 0,
      gateReviewCount: 0,
    };

    expect(notificationContent(entry)).toEqual({
      title: "PR の確認待ちが3件あるため待っています",
      body: "PR を確認すると次のタスクに着手します",
      tag: "idle:review_backlog",
      url: "/",
    });
  });

  test("tells a full review backlog with the stops that wait for input", () => {
    const entry: AttentionEntry = {
      key: "idle:review_backlog",
      kind: "review_backlog",
      inReviewCount: 2,
      awaitingInputCount: 1,
      gateReviewCount: 0,
    };

    expect(notificationContent(entry)).toEqual({
      title: "PR の確認待ちが2件、入力待ちが1件あるため待っています",
      body: "PR を確認するか、入力待ちに対応すると次のタスクに着手します",
      tag: "idle:review_backlog",
      url: "/",
    });
  });

  test("tells a stop that waits for input and opens the runs of the item", () => {
    const entry: AttentionEntry = {
      key: "input:input-1",
      kind: "input_needed",
      workItemId: "item-1",
      workItemNumber: 1,
      title: "ログインを直す",
    };

    expect(notificationContent(entry)).toEqual({
      title: "作業が止まり入力を待っています",
      body: "ログインを直す",
      tag: "input:input-1",
      url: "/items/item-1/runs",
    });
  });

  test("tells a failed CI with the reason and the title of the item", () => {
    const entry: AttentionEntry = {
      key: "pull_request_ci_failed:run-1:abc",
      kind: "pull_request_ci_failed",
      workItemId: "item-1",
      workItemNumber: 1,
      title: "ログインを直す",
      cause: null,
      reason: "auto_run_off",
    };

    expect(notificationContent(entry)).toEqual({
      title:
        "PR の CI が失敗しています。自動進行が無効だったので、まだ原因を調べていません",
      body: "ログインを直す",
      tag: "pull_request_ci_failed:run-1:abc",
      url: "/items/item-1/runs",
    });
  });

  test("tells a paused item that waits for the workflow changes to be checked", () => {
    const entry: AttentionEntry = {
      key: "paused:run-1",
      kind: "decision_needed",
      reason: "ci_files_changed",
      workItemId: "item-1",
      workItemNumber: 1,
      title: "Add a login form",
    };

    expect(notificationContent(entry)).toEqual({
      title: "ワークフローの変更を確認してください",
      body: "Add a login form",
      tag: "paused:run-1",
      url: "/items/item-1/runs",
    });
  });

  test("tells a repeated failure with the failure sentence only", () => {
    const entry: AttentionEntry = {
      key: "failures:run-2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      stopped: false,
      workItemId: "item-2",
      workItemNumber: 1,
      title: "Fix the layout",
    };

    expect(notificationContent(entry)).toEqual({
      title: "直近2回の実行が同じ理由で失敗しました",
      body: FAILURE_TEXTS.checks_failed,
      tag: "failures:run-2",
      url: "/items/item-2/runs",
    });
  });

  test.each([
    ["change_request_answered", "修正依頼に回答しました"],
    ["change_request_declined", "修正依頼を見送りました"],
    [
      "comment_intake_paused",
      "コメントの受け取りと、衝突と失敗した CI の自動の修正を止めました",
    ],
    ["reply_held", "GitHub への返信を止めました"],
    ["pull_request_conflicting", "PR が既定のブランチと衝突しています"],
  ] as const)(
    "tells an entry of the kind %s with the name of the item",
    (kind, title) => {
      const entry: AttentionEntry = {
        key: "change_request:run-3",
        kind,
        workItemId: "item-2",
        workItemNumber: 1,
        title: "Fix the layout",
      };

      expect(notificationContent(entry)).toEqual({
        title,
        body: "Fix the layout",
        tag: "change_request:run-3",
        url: "/items/item-2/runs",
      });
    },
  );

  test("tells a change of the Issue with the name of the item and opens the status tab", () => {
    const entry: AttentionEntry = {
      key: "issue_changed:item-2",
      kind: "issue_changed",
      workItemId: "item-2",
      workItemNumber: 1,
      title: "Add search",
      bodyEdited: true,
      newComments: 2,
    };

    expect(notificationContent(entry)).toEqual({
      title: "元の Issue の本文が編集され、新しいコメントが2件あります",
      body: "Add search",
      tag: "issue_changed:item-2",
      url: "/items/item-2/runs",
    });
  });

  test("tells a scheduled check that stopped and opens its row", () => {
    const entry: AttentionEntry = {
      key: "scheduled_check:c1:command_changed:1",
      kind: "scheduled_check_stopped",
      reason: "command_changed",
      productId: "product-1",
      repository: "acme/web",
      name: "依存の脆弱性",
    };

    expect(notificationContent(entry)).toEqual({
      title: "点検のコマンドが変わったので、承認するまで実行されません",
      body: "依存の脆弱性（acme/web）",
      tag: "scheduled_check:c1:command_changed:1",
      url: scheduledCheckPath({
        productId: "product-1",
        repository: "acme/web",
        name: "依存の脆弱性",
      }),
    });
  });

  test("tells a new phone and opens the page where it can be removed", () => {
    expect(
      notificationContent({
        key: "phone_registered:p1",
        kind: "phone_registered",
        name: "iPhone",
      }),
    ).toEqual({
      title: "デバイス「iPhone」を登録しました",
      body: "心当たりがなければ、設定の「デバイス」で外してください。",
      tag: "phone_registered:p1",
      url: "/settings/devices",
    });
  });

  test("tells a surge of internal errors with its start and opens the failures of the stats", () => {
    // 今年かどうかで年を書くので、今の時刻から作る。
    const startedAt = new Date();

    expect(
      notificationContent({
        key: "internal_error_surge:1",
        kind: "internal_error_surge",
        startedAt: startedAt.toISOString(),
      }),
    ).toEqual({
      title: "内部エラーが急に増えています",
      body: `${formatDateTime(startedAt, startedAt)} から増えています。統計の「失敗」で内訳を見られます。`,
      tag: "internal_error_surge:1",
      url: STATS_TAB_PATHS.failures,
    });
  });

  test("tells a problem after the merge with the name of the item and opens the status tab", () => {
    const entry: AttentionEntry = {
      key: "post_merge:run-3:ci_failed",
      kind: "post_merge_problem",
      workItemId: "item-2",
      workItemNumber: 1,
      title: "Add search",
      problem: "ci_failed",
    };

    expect(notificationContent(entry)).toEqual({
      title: "マージの後の CI が失敗しました",
      body: "Add search",
      tag: "post_merge:run-3:ci_failed",
      url: "/items/item-2/runs",
    });
  });

  test("tells an investigation result with the name of the item and opens the result", () => {
    const entry: AttentionEntry = {
      key: "investigation_reported:run-3",
      kind: "investigation_reported",
      workItemId: "item-2",
      workItemNumber: 1,
      title: "Why is the build slow",
    };

    expect(notificationContent(entry)).toEqual({
      title: "調査の結果が出ました",
      body: "Why is the build slow",
      tag: "investigation_reported:run-3",
      url: "/items/item-2/result",
    });
  });

  test("tells a change request that could not be applied with the name of the item", () => {
    const entry: AttentionEntry = {
      key: "change_request:run-3",
      kind: "change_request_failed",
      failureKind: "branch_diverged",
      workItemId: "item-2",
      workItemNumber: 1,
      title: "Fix the layout",
    };

    expect(notificationContent(entry)).toEqual({
      title: "修正依頼に対応できませんでした",
      body: "Fix the layout",
      tag: "change_request:run-3",
      url: "/items/item-2/runs",
    });
  });

  test("escapes the ID in the path", () => {
    const entry: AttentionEntry = {
      key: "failures:run-2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      stopped: false,
      workItemId: "a/b",
      workItemNumber: 1,
      title: "t",
    };

    expect(notificationContent(entry).url).toBe("/items/a%2Fb/runs");
  });
});

describe("enabledNotificationContent", () => {
  test("confirms that notifications are on and says what comes next", () => {
    expect(enabledNotificationContent("/items/item-1/runs?x=1")).toEqual({
      title: "通知を有効にしました",
      body: "対応が必要になったらここに通知します",
      tag: "enabled",
      url: "/items/item-1/runs?x=1",
    });
  });
});

describe("phoneNotificationContent", () => {
  test("opens the list for a login, because phones have no screen for it", () => {
    const entry: AttentionEntry = {
      key: "idle:not_logged_in",
      kind: "start_blocked",
      reason: "not_logged_in",
    };

    expect(phoneNotificationContent(entry)).toEqual({
      ...notificationContent(entry),
      url: "/",
    });
  });

  test("says that another phone is removed on the screen of the Mac", () => {
    const entry: AttentionEntry = {
      key: "phone_registered:p1",
      kind: "phone_registered",
      name: "iPad",
    };

    expect(phoneNotificationContent(entry)).toEqual({
      title: "デバイス「iPad」を登録しました",
      body: "心当たりがなければ、Mac の画面で外してください。",
      tag: "phone_registered:p1",
      url: "/",
    });
  });

  test("opens the same screen as on the Mac for a work item", () => {
    const entry: AttentionEntry = {
      key: "input:input-1",
      kind: "input_needed",
      workItemId: "item-1",
      title: "ログイン画面を直す",
      workItemNumber: 12,
    };

    expect(phoneNotificationContent(entry)).toEqual(notificationContent(entry));
  });
});
