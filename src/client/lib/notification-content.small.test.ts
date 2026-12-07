import { describe, expect, test } from "bun:test";

import {
  enabledNotificationContent,
  notificationContent,
} from "@/client/lib/notification-content";
import type { AttentionEntry } from "@/shared/attention-text";
import { FAILURE_TEXTS } from "@/shared/run-failure-text";

describe("notificationContent", () => {
  test.each([
    ["not_logged_in", "claude にログインしてください", "/settings/agent"],
    ["login_expired", "claude のログインの期限が切れました", "/settings/agent"],
    ["gh_not_logged_in", "gh にログインしてください", "/"],
    ["leak_scanner_missing", "gitleaks を入れてください", "/"],
    ["gh_missing", "gh が見つかりません", "/"],
    ["gh_unexpected", "GitHub の答えを読めませんでした", "/"],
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
    };

    expect(notificationContent(entry)).toEqual({
      title: "確認待ちが 3 件あるため、待っています",
      body: "PR を確認すると、次の項目に着手します",
      tag: "idle:review_backlog",
      url: "/",
    });
  });

  test("tells a paused item that waits for the workflow changes to be checked", () => {
    const entry: AttentionEntry = {
      key: "paused:run-1",
      kind: "decision_needed",
      reason: "ci_files_changed",
      workItemId: "item-1",
      title: "Add a login form",
      productId: "product-1",
    };

    expect(notificationContent(entry)).toEqual({
      title: "ワークフローの変更を確かめてください",
      body: "Add a login form",
      tag: "paused:run-1",
      url: "/items/item-1/runs",
    });
  });

  test("sends the CI settings check to the settings of the product", () => {
    const entry: AttentionEntry = {
      key: "paused:run-1",
      kind: "decision_needed",
      reason: "ci_exposure",
      workItemId: "item-1",
      title: "Add a login form",
      productId: "product-1",
    };

    expect(notificationContent(entry)).toEqual({
      title: "CI の設定を確かめてください",
      body: "Add a login form",
      tag: "paused:run-1",
      url: "/products/product-1/settings",
    });
  });

  test("sends the CI settings check to the item when it has no product", () => {
    const entry: AttentionEntry = {
      key: "paused:run-1",
      kind: "decision_needed",
      reason: "ci_exposure",
      workItemId: "item-1",
      title: "Add a login form",
      productId: null,
    };

    expect(notificationContent(entry).url).toBe("/items/item-1/runs");
  });

  test("sends a config draft that awaits approval to its repository's row", () => {
    const entry: AttentionEntry = {
      key: "draft:prep-1:2",
      kind: "draft_awaiting_approval",
      repository: "acme/web",
      productId: "product-1",
    };

    expect(notificationContent(entry)).toEqual({
      title: "acme/web の設定の案を確かめてください",
      body: "確かめるまで、このリポジトリの作業項目は着手されません",
      tag: "draft:prep-1:2",
      url: "/products/product-1/settings?repository=acme%2Fweb",
    });
  });

  test("sends a failed config draft to its repository's row", () => {
    const entry: AttentionEntry = {
      key: "draft_failed:prep-1",
      kind: "draft_failed",
      repository: "acme/web",
      productId: "product-1",
    };

    expect(notificationContent(entry)).toEqual({
      title: "acme/web の設定の案を作れませんでした",
      body: "作り直すまで、このリポジトリの作業項目は着手されません",
      tag: "draft_failed:prep-1",
      url: "/products/product-1/settings?repository=acme%2Fweb",
    });
  });

  test("tells a repeated failure with the failure sentence only", () => {
    const entry: AttentionEntry = {
      key: "failures:run-2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      workItemId: "item-2",
      title: "Fix the layout",
    };

    expect(notificationContent(entry)).toEqual({
      title: "同じ理由の失敗が続いています",
      body: FAILURE_TEXTS.checks_failed,
      tag: "failures:run-2",
      url: "/items/item-2/runs",
    });
  });

  test("escapes the ID in the path", () => {
    const entry: AttentionEntry = {
      key: "failures:run-2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      workItemId: "a/b",
      title: "t",
    };

    expect(notificationContent(entry).url).toBe("/items/a%2Fb/runs");
  });
});

describe("enabledNotificationContent", () => {
  test("confirms that notifications are on and says what comes next", () => {
    expect(enabledNotificationContent("/items/item-1/runs?x=1")).toEqual({
      title: "通知を有効にしました",
      body: "人の出番が来たら、ここに知らせます",
      tag: "enabled",
      url: "/items/item-1/runs?x=1",
    });
  });
});
