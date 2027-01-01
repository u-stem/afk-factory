import { describe, expect, test } from "bun:test";

import {
  awayNoticeOf,
  awayRowOf,
  awayTabOf,
} from "@/client/features/away/lib/away-rows";
import type { AwayItemRow, AwayNotice } from "@/shared/api-types";
import { INPUT_NEEDED_TITLE } from "@/shared/attention-text";
import { DECISION_PAUSE_TEXTS, FAILURE_TEXTS } from "@/shared/run-failure-text";
import {
  INVESTIGATION_REPORTED_TEXT,
  REVIEW_REPORTED_TEXT,
} from "@/shared/run-labels";

const NOW = Date.parse("2026-12-20T12:00:00Z");

function rowOf(overrides: Partial<AwayItemRow> = {}): AwayItemRow {
  return {
    workItemId: "11111111-1111-4111-8111-111111111111",
    number: 7,
    title: "Add the stock count",
    kind: "feature",
    status: "done",
    productName: "Store",
    pullRequest: null,
    changeSummary: null,
    contradicted: false,
    failureKind: null,
    pauseReason: null,
    postMergeProblem: null,
    splitParent: false,
    at: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

describe("awayTabOf", () => {
  test.each([
    ["a finished feature", { kind: "feature", status: "done" }, "description"],
    [
      "a pull request waiting for a person",
      { kind: "feature", status: "in_review" },
      "runs",
    ],
    ["a failure", { kind: "bug", status: "failed" }, "runs"],
    ["a question", { kind: "feature", status: "awaiting_input" }, "runs"],
    ["a decision pause", { kind: "feature", status: "paused" }, "runs"],
    ["a merge check", { kind: "feature", status: "merge_checking" }, "runs"],
    [
      "a parent waiting for its children",
      { kind: "feature", status: "awaiting_children", splitParent: true },
      "runs",
    ],
    [
      "a finished investigation",
      { kind: "investigation", status: "done" },
      "result",
    ],
    [
      "a reported investigation",
      { kind: "investigation", status: "reported" },
      "result",
    ],
    ["a reported review", { kind: "review", status: "reported" }, "result"],
    ["a finished review", { kind: "review", status: "done" }, "result"],
    ["a failed review", { kind: "review", status: "failed" }, "runs"],
    ["a waiting review", { kind: "review", status: "todo" }, "runs"],
    ["a canceled review", { kind: "review", status: "canceled" }, "runs"],
    [
      "a finished parent, whose children are listed there",
      { kind: "feature", status: "done", splitParent: true },
      "runs",
    ],
    ["a waiting item", { kind: "feature", status: "todo" }, "description"],
    ["a running item", { kind: "feature", status: "running" }, "description"],
    ["a held item", { kind: "feature", status: "on_hold" }, "description"],
    ["a canceled item", { kind: "feature", status: "canceled" }, "description"],
    [
      "a reported feature",
      { kind: "feature", status: "reported" },
      "description",
    ],
  ] as const)("opens the tab for %s", (_name, row, expected) => {
    expect(awayTabOf({ splitParent: false, ...row })).toBe(expected);
  });
});

describe("awayRowOf", () => {
  test("keeps the facts that the columns show", () => {
    expect(awayRowOf(rowOf(), NOW)).toMatchObject({
      key: "11111111-1111-4111-8111-111111111111",
      number: 7,
      title: "Add the stock count",
      status: "done",
      product: "Store",
      at: "2026-12-20T10:00:00.000Z",
    });
  });

  test("leaves the product empty when the item has none", () => {
    expect(awayRowOf(rowOf({ productName: null }), NOW).product).toBeNull();
  });

  test("leaves the time empty when the history does not tell it", () => {
    expect(awayRowOf(rowOf({ at: null }), NOW).at).toBeNull();
  });

  test("points at the tab of the item", () => {
    expect(
      awayRowOf(rowOf({ kind: "review", status: "reported" }), NOW).link,
    ).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      tab: "result",
    });
  });

  test("carries the pull request, the size and the changes that need caution", () => {
    const row = awayRowOf(
      rowOf({
        status: "in_review",
        pullRequest: {
          number: 214,
          url: "https://github.com/acme/web/pull/214",
        },
        changeSummary: {
          fileCount: 1,
          addedLines: 2,
          deletedLines: 3,
          binaryFileCount: 0,
          productionLines: null,
          flags: [{ kind: "migrations", count: 1, label: "マイグレーション" }],
        },
        contradicted: true,
      }),
      NOW,
    );
    expect([
      row.pullRequest?.number,
      row.size?.fileCount,
      row.caution,
      row.contradicted,
    ]).toEqual([214, 1, "注意が必要な変更: マイグレーション", true]);
  });
});

describe("the sentence under a row", () => {
  test("says the failure of a failed item with the sentence of the list", () => {
    expect(
      awayRowOf(rowOf({ status: "failed", failureKind: "checks_failed" }), NOW)
        .note,
    ).toBe(FAILURE_TEXTS.checks_failed);
  });

  test("says nothing for a failed item whose failure is unknown", () => {
    expect(
      awayRowOf(rowOf({ status: "failed", failureKind: null }), NOW).note,
    ).toBeUndefined();
  });

  test("says that a question waits for an answer with the sentence of the notification", () => {
    expect(awayRowOf(rowOf({ status: "awaiting_input" }), NOW).note).toBe(
      INPUT_NEEDED_TITLE,
    );
  });

  test("says what a decision pause waits for", () => {
    expect(
      awayRowOf(
        rowOf({ status: "paused", pauseReason: "ci_files_changed" }),
        NOW,
      ).note,
    ).toBe(DECISION_PAUSE_TEXTS.ci_files_changed);
  });

  test("shows a decision pause as waiting to be confirmed", () => {
    expect(
      awayRowOf(rowOf({ status: "paused", pauseReason: "design_review" }), NOW)
        .status,
    ).toBe("in_review");
  });

  test("says nothing for a pause without a reason", () => {
    expect(
      awayRowOf(rowOf({ status: "paused", pauseReason: null }), NOW).note,
    ).toBeUndefined();
  });

  test("says nothing for a pause that the person made", () => {
    expect(
      awayRowOf(rowOf({ status: "paused", pauseReason: "user" }), NOW).note,
    ).toBeUndefined();
  });

  test("says the run was cut off for a pause that it does not resume", () => {
    expect(
      awayRowOf(
        rowOf({ status: "paused", pauseReason: "factory_stopped" }),
        NOW,
      ).note,
    ).toBe("実行が途切れました");
  });

  test.each([
    ["ci_failed", "マージの後の CI が失敗しました"],
    ["ci_pending", "マージの後の CI が終わっていません"],
  ] as const)(
    "says the problem %s of the merge check with the sentence of the list",
    (problem, expected) => {
      expect(
        awayRowOf(
          rowOf({ status: "merge_checking", postMergeProblem: problem }),
          NOW,
        ).note,
      ).toBe(expected);
    },
  );

  test("says nothing for a merge check that has no problem", () => {
    expect(
      awayRowOf(rowOf({ status: "merge_checking" }), NOW).note,
    ).toBeUndefined();
  });

  test("says that an investigation has a result", () => {
    expect(
      awayRowOf(rowOf({ kind: "investigation", status: "reported" }), NOW).note,
    ).toBe(INVESTIGATION_REPORTED_TEXT);
  });

  test("says that a review has a result", () => {
    expect(
      awayRowOf(rowOf({ kind: "review", status: "reported" }), NOW).note,
    ).toBe(REVIEW_REPORTED_TEXT);
  });

  test.each([
    "todo",
    "running",
    "in_review",
    "on_hold",
    "awaiting_children",
    "done",
    "canceled",
  ] as const)("says nothing for a %s item", (status) => {
    expect(awayRowOf(rowOf({ status }), NOW).note).toBeUndefined();
  });
});

describe("awayNoticeOf", () => {
  test("says how long the usage limit stopped the runs", () => {
    const notice: AwayNotice = { kind: "limit", limitedMs: 46 * 60_000 };
    expect(awayNoticeOf(notice)).toEqual({
      key: "limit",
      kind: "limit",
      title: "利用の上限で、46分止まっていました",
      note: undefined,
      target: "none",
    });
  });

  test("says that the factory was updated with the two versions", () => {
    const notice: AwayNotice = {
      kind: "update",
      from: "v0.31.0",
      to: "v0.32.0",
    };
    expect(awayNoticeOf(notice)).toEqual({
      key: "update",
      kind: "update",
      title: "ファクトリーを更新しました",
      note: "v0.31.0 → v0.32.0",
      target: "settings",
    });
  });

  test("says how many tasks came from the defects that the audits found", () => {
    const notice: AwayNotice = { kind: "defect", count: 2 };
    expect(awayNoticeOf(notice)).toEqual({
      key: "defect",
      kind: "defect",
      title: "監査が見つけた不具合から、タスクを2件追加しました",
      note: undefined,
      target: "tasks",
    });
  });

  test("says how many tasks came from the proposals", () => {
    const notice: AwayNotice = { kind: "proposal", count: 3 };
    expect(awayNoticeOf(notice)).toEqual({
      key: "proposal",
      kind: "proposal",
      title: "監査の提案から、タスクを3件追加しました",
      note: undefined,
      target: "tasks",
    });
  });

  test("says how many scheduled checks ran with their results", () => {
    const notice: AwayNotice = {
      kind: "scheduled_checks",
      counts: [
        { outcome: "passed", count: 2 },
        { outcome: "item_added", count: 1 },
      ],
    };
    expect(awayNoticeOf(notice)).toEqual({
      key: "scheduled_checks",
      kind: "scheduled_checks",
      title: "点検が3件終わりました",
      note: "問題なし: 2件 · タスクを追加した: 1件",
      target: "scheduled-checks",
    });
  });
});
