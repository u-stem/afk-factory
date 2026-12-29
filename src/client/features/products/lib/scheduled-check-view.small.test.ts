import { describe, expect, test } from "bun:test";

import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import {
  checkActionsOf,
  type CheckFacts,
  checkNoticeOf,
  checkResultViews,
  lastResultText,
  nextRunOf,
  stopReasonText,
} from "@/client/features/products/lib/scheduled-check-view";

const NOW = new Date(2026, 11, 29, 10, 0);
const SETTING = {
  id: "c1",
  enabled: true,
  approvedCommand: "bun audit",
  schedule: { cadence: "daily", minuteOfDay: 540 },
  passGhLogin: false,
} as const;
const DISABLED = { ...SETTING, enabled: false };
const PROGRESS: NonNullable<ScheduledCheckRow["progress"]> = {
  activity: null,
  nextDueAt: new Date(2026, 11, 30, 9, 0).toISOString(),
  block: null,
  last: null,
};

function facts(over: Partial<CheckFacts> = {}): CheckFacts {
  return {
    state: "ready",
    setting: SETTING,
    progress: PROGRESS,
    results: [],
    ...over,
  };
}

describe("stopReasonText", () => {
  test.each([
    ["runs", {}, undefined],
    ["is not set up", { state: "unset", setting: null }, undefined],
    ["was not read yet", { state: "config_unread" }, undefined],
    [
      "has a changed command",
      { state: "command_changed" },
      "コマンドが変わったので、承認するまで実行されません",
    ],
    [
      "has a file with the wrong shape",
      { state: "config_invalid" },
      "設定ファイルの形式が正しくないので、点検できません",
    ],
    [
      "has a file that cannot be read",
      { state: "config_unreadable" },
      "設定ファイルがないか、読み取れません",
    ],
    ["left the file", { state: "not_in_config" }, "設定ファイルにありません"],
    ["is disabled", { state: "command_changed", setting: DISABLED }, undefined],
  ] as const)("knows why a check that %s does not run", (_case, over, text) => {
    expect(stopReasonText(facts(over))).toBe(text);
  });

  test.each([
    ["cannot_run", null, "コマンドを実行できませんでした"],
    [
      "cannot_run",
      { outcome: "cannot_run", reason: "setup_failed" },
      "コマンドを実行できませんでした（setup に失敗）",
    ],
    [
      "unverified",
      { outcome: "unverified", reason: null },
      "通信エラーなどで結果を確認できていません",
    ],
    [
      "command_changed",
      null,
      "設定ファイルが修正されたので、まもなく点検を再開します",
    ],
    [
      "config_invalid",
      null,
      "設定ファイルが修正されたので、まもなく点検を再開します",
    ],
  ] as const)(
    "tells the reason %s with what the last round says",
    (block, last, text) => {
      const progress = {
        ...PROGRESS,
        block,
        last: last && { ...last, finishedAt: NOW.toISOString() },
      };

      expect(stopReasonText(facts({ progress }))).toBe(text);
    },
  );

  test("keeps the reason of the watcher while the file is still unread", () => {
    const progress = { ...PROGRESS, block: "command_changed" } as const;

    expect(stopReasonText(facts({ state: "config_unread", progress }))).toBe(
      "コマンドが変わったので、承認するまで実行されません",
    );
  });
});

describe("lastResultText", () => {
  test("has nothing before the first round", () => {
    expect([
      lastResultText(facts()),
      lastResultText(facts({ progress: null })),
    ]).toEqual([undefined, undefined]);
  });
});

describe("nextRunOf", () => {
  test.each([
    ["no progress", null, undefined],
    [
      "a running round",
      { activity: "running" },
      { kind: "now", text: "実行中" },
    ],
    [
      "a requested round",
      { activity: "requested" },
      { kind: "now", text: "まもなく実行します" },
    ],
    ["no time", { nextDueAt: null }, undefined],
    [
      "a time that has come",
      { nextDueAt: new Date(2026, 11, 29, 9, 59).toISOString() },
      { kind: "now", text: "まもなく実行します" },
    ],
    [
      "a time later today",
      { nextDueAt: new Date(2026, 11, 29, 18, 0).toISOString() },
      { kind: "time", text: "18:00" },
    ],
    ["a time on another day", {}, { kind: "time", text: "12月30日 9:00" }],
  ] as const)("tells %s", (_case, over, text) => {
    const progress = over && { ...PROGRESS, ...over };

    expect(nextRunOf(facts({ progress }), NOW)).toEqual(text);
  });
});

describe("checkResultViews", () => {
  test("gives the time, the word with its reason, and the added work item", () => {
    const finishedAt = new Date(2026, 11, 28, 9, 0).toISOString();
    expect(
      checkResultViews(
        [
          {
            id: 2,
            finishedAt,
            outcome: "item_added",
            reason: null,
            workItem: { id: "w1", number: 7 },
          },
          {
            id: 1,
            finishedAt,
            outcome: "cannot_run",
            reason: "timed_out",
            workItem: null,
          },
        ],
        NOW,
      ),
    ).toEqual([
      {
        id: 2,
        at: "12月28日 9:00",
        outcome: "item_added",
        text: "タスクを追加した",
        workItem: { id: "w1", text: "AFK-7" },
      },
      {
        id: 1,
        at: "12月28日 9:00",
        outcome: "cannot_run",
        text: "実行できなかった（時間の上限を超過）",
        workItem: null,
      },
    ]);
  });
});

describe("checkActionsOf", () => {
  test.each([
    ["runs", {}, ["run", "configure", "disable"]],
    [
      "could not run",
      { progress: { ...PROGRESS, block: "cannot_run" } },
      ["run", "configure", "disable"],
    ],
    ["is disabled", { setting: DISABLED }, ["enable", "configure"]],
    ["is not set up", { state: "unset", setting: null }, ["configure"]],
    ["was not read yet", { state: "config_unread" }, ["disable"]],
    [
      "is disabled and not read yet",
      { state: "config_unread", setting: DISABLED },
      [],
    ],
    ["has a changed command", { state: "command_changed" }, []],
    ["left the file", { state: "not_in_config" }, []],
  ] as const)("offers what fits a check that %s", (_case, over, actions) => {
    expect(checkActionsOf(facts(over))).toEqual([...actions]);
  });
});

describe("checkNoticeOf", () => {
  test.each([
    ["runs", {}, undefined],
    ["is disabled", { setting: DISABLED }, undefined],
    [
      "could not run",
      { progress: { ...PROGRESS, block: "cannot_run" } },
      { text: "コマンドを実行できませんでした", actions: [] },
    ],
    [
      "has a changed command",
      { state: "command_changed" },
      {
        text: "コマンドが変わったので、承認するまで実行されません",
        actions: ["approve", "disable"],
      },
    ],
    [
      "was disabled before its command changed",
      { state: "command_changed", setting: DISABLED },
      {
        text: "コマンドが変わったので、承認するまで有効にできません",
        actions: ["approve"],
      },
    ],
    [
      "has a file with the wrong shape",
      { state: "config_invalid" },
      {
        text: "設定ファイルの形式が正しくないので、点検できません",
        actions: ["recheck", "disable"],
      },
    ],
    [
      "is disabled and cannot be read",
      { state: "config_unreadable", setting: DISABLED },
      {
        text: "設定ファイルがないか、読み取れません",
        actions: ["recheck"],
      },
    ],
    [
      "left the file",
      { state: "not_in_config" },
      { text: "設定ファイルにありません", actions: ["remove"] },
    ],
  ] as const)(
    "tells what to do about a check that %s",
    (_case, over, notice) => {
      expect(checkNoticeOf(facts(over))).toEqual(
        notice && { ...notice, actions: [...notice.actions] },
      );
    },
  );
});
