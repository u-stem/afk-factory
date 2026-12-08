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
      { key: "a", kind: "review_backlog", inReviewCount: 3 },
      "確認待ちが 3 件あるため、待っています",
      "PR を確認すると、次の項目に着手します",
    ],
    [
      "a config draft that awaits approval",
      {
        key: "a",
        kind: "draft_awaiting_approval",
        repository: "acme/web",
        productId: "p",
      },
      "acme/web の設定の案を確かめてください",
      "確かめるまで、このリポジトリの作業項目は着手されません",
    ],
    [
      "a config draft that failed",
      {
        key: "a",
        kind: "draft_failed",
        repository: "acme/web",
        productId: "p",
      },
      "acme/web の設定の案を作れませんでした",
      "作り直すまで、このリポジトリの作業項目は着手されません",
    ],
    [
      "workflow changes to check",
      {
        key: "a",
        kind: "decision_needed",
        reason: "ci_files_changed",
        workItemId: "w",
        title: "ログインを直す",
        productId: null,
      },
      "ワークフローの変更を確かめてください",
      "ログインを直す",
    ],
    [
      "CI settings to check",
      {
        key: "a",
        kind: "decision_needed",
        reason: "ci_exposure",
        workItemId: "w",
        title: "ログインを直す",
        productId: "p",
      },
      "CI の設定を確かめてください",
      "ログインを直す",
    ],
    [
      "a setup draft to approve",
      {
        key: "a",
        kind: "decision_needed",
        reason: "draft_approval",
        workItemId: "w",
        title: "acme/web の初期設定",
        productId: "p",
      },
      "設定の案を確かめてください",
      "acme/web の初期設定",
    ],
    [
      "repeated failure",
      {
        key: "a",
        kind: "repeated_failure",
        failureKind: "checks_failed",
        workItemId: "w",
        title: "ログインを直す",
      },
      "同じ理由の失敗が続いています",
      "検証が通りませんでした",
    ],
  ])("tells the entry (%s)", (_case, entry, title, body) => {
    expect(attentionText(entry)).toEqual({ title, body });
  });
});

describe("ATTENTION_CONDITIONS", () => {
  test("lists a condition for each kind of attention, in the order the server collects them", () => {
    expect(Object.keys(ATTENTION_CONDITIONS)).toEqual([
      "start_blocked",
      "review_backlog",
      "draft_awaiting_approval",
      "draft_failed",
      "decision_needed",
      "repeated_failure",
    ]);
  });
});
