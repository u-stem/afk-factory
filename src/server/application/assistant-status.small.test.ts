import { describe, expect, test } from "bun:test";

import {
  type AssistantFactory,
  type AssistantListedItem,
  type AssistantRun,
  type AssistantWorkItem,
  factoryStatusPart,
  openWorkItemsPart,
  viewPart,
  workItemParts,
} from "@/server/application/assistant-status";
import { ASSISTANT_LIMITS } from "@/server/domain/assistant";
import type { UntrustedPart } from "@/server/domain/untrusted-text";

// 時刻は、サーバーの時間帯の時計で書くので、時間帯のある作り方をする。
const NOW = new Date(2026, 11, 23, 18, 5);
const LATER = new Date(2026, 11, 24, 9, 0);

const FACTORY: AssistantFactory = {
  settings: {
    autoRun: true,
    parallelRuns: 3,
    reviewBacklogLimit: 5,
    timeLimitMinutes: 60,
    budgetUsd: 10,
    usageThresholdPercent: 80,
    weeklyUsageThresholdPercent: 90,
  },
  usage: null,
  idleReason: null,
  holdUntilMs: null,
  inReviewCount: 2,
  awaitingInputCount: 1,
  gateReviewCount: 0,
  attention: [],
};

function factoryText(overrides: Partial<AssistantFactory> = {}): string {
  return factoryStatusPart({ ...FACTORY, ...overrides }, NOW).text;
}

describe("factoryStatusPart", () => {
  test("writes the settings, the counts and the time", () => {
    expect(factoryText()).toBe(
      [
        "- 今の時刻: 12月23日 18:05",
        "- 自動進行: 有効です",
        "- 同時に動かす数の上限: 3",
        "- 確認待ちの上限: 5件（今は、PR の確認待ち2件、入力待ち1件、要件と設計の確認待ち0件）",
        "- 1回の実行の上限: 60分、10ドル",
        "- 新しく着手しない使用率: 5時間の枠は80%、週の枠は90%",
        "- 利用の枠の使用率: まだ分かりません",
        "- 人の出番として知らせていること（PR の確認待ちは、ここになくても人の出番である）: ありません",
      ].join("\n"),
    );
  });

  test("says only once that new work is held", () => {
    expect(
      factoryText({ idleReason: "held", holdUntilMs: 1 }).match(/更新の準備/g),
    ).toHaveLength(1);
  });

  test.each<[string, Partial<AssistantFactory>, string]>([
    [
      "that the auto-run is off",
      { settings: { ...FACTORY.settings, autoRun: false } },
      "- 自動進行: 無効です",
    ],
    [
      "why no work starts",
      { idleReason: "busy" },
      "- 新しい作業を始めていない理由: 実行の枠が埋まっています",
    ],
    [
      "that new work is held",
      { holdUntilMs: 1 },
      "- 更新の準備のため、新しい作業の開始を止めています",
    ],
    [
      "how much of a usage window is used",
      {
        usage: {
          windows: [{ key: "five_hour", utilization: 0.344, resetsAt: LATER }],
        },
      },
      "- 5時間の枠の使用率: 34%（12月24日 9:00 に解除）",
    ],
    [
      "a usage window that has been released as unused",
      {
        usage: {
          windows: [{ key: "seven_day", utilization: 0.9, resetsAt: NOW }],
        },
      },
      "- 週の枠の使用率: 0%",
    ],
    [
      "a work item that waits for a person",
      {
        attention: [
          {
            key: "k",
            kind: "input_needed",
            workItemId: "item-9",
            workItemNumber: 9,
            title: "検索\nを直す",
          },
        ],
      },
      "- 人の出番として知らせていること（PR の確認待ちは、ここになくても人の出番である）:\n  - AFK-9「検索?を直す」: 作業が止まり入力を待っています",
    ],
    [
      "a cause that is not about one work item",
      {
        attention: [
          {
            key: "k",
            kind: "repeated_failure",
            failureKind: "checks_failed",
            stopped: false,
            workItemId: "item-9",
            workItemNumber: 9,
            title: "検索",
          },
        ],
      },
      "- 人の出番として知らせていること（PR の確認待ちは、ここになくても人の出番である）:\n  - 直近2回の実行が同じ理由で失敗しました",
    ],
  ])("writes %s", (_case, overrides, line) => {
    expect(`${factoryText(overrides)}\n`).toContain(`${line}\n`);
  });
});

const LISTED: AssistantListedItem = {
  number: 9,
  title: "検索",
  kind: "bug",
  status: "todo",
  startBlocker: null,
  changeRequestQueued: false,
  pullRequestConflicting: false,
  inputState: null,
  continuationWait: null,
  findingFixWait: null,
  factoryWait: null,
  stopResume: "none",
  run: null,
};

const LISTED_RUN = {
  phase: "implementing",
  pauseReason: null,
  resumeRequestedAt: null,
  failureKind: null,
} as const;

function listedText(overrides: Partial<AssistantListedItem>): string {
  return openWorkItemsPart([{ ...LISTED, ...overrides }]).text;
}

describe("openWorkItemsPart", () => {
  test.each<[string, Partial<AssistantListedItem>, string]>([
    ["nothing to add", {}, "着手待ち"],
    [
      "why it cannot start",
      { startBlocker: "no_product" },
      "着手待ち: プロダクトを選んでください",
    ],
    [
      "the phase of a running item",
      { status: "running", run: LISTED_RUN },
      "進行中: 段階は実装",
    ],
    [
      "why it is paused",
      { status: "paused", run: { ...LISTED_RUN, pauseReason: "user" } },
      "一時停止: 利用者が止めました",
    ],
    [
      "that it resumes by itself",
      {
        status: "paused",
        run: { ...LISTED_RUN, pauseReason: "factory_stopped" },
        stopResume: "will_resume",
      },
      "一時停止: 実行が途切れました。自動で再開します",
    ],
    [
      "that it does not resume by itself",
      {
        status: "paused",
        run: { ...LISTED_RUN, pauseReason: "factory_stopped" },
        stopResume: "gave_up",
      },
      "一時停止: 実行が途切れました。自動では再開しませんでした",
    ],
    ["a paused item without a reason", { status: "paused" }, "一時停止"],
    [
      "the design that waits to be confirmed, with the name on the screen",
      {
        status: "paused",
        run: { ...LISTED_RUN, pauseReason: "design_review" },
      },
      "確認待ち: 設計の確認を待っています",
    ],
    [
      "that the person has confirmed the design already",
      {
        status: "paused",
        run: {
          ...LISTED_RUN,
          pauseReason: "design_review",
          resumeRequestedAt: NOW,
        },
      },
      "確認待ち: ファクトリーが進めるのを待っています（人の番ではない）",
    ],
    [
      "why it failed",
      { status: "failed", run: { ...LISTED_RUN, failureKind: "no_commits" } },
      "失敗: エージェントが何もコミットしませんでした",
    ],
    ["a failure without a kind", { status: "failed", run: LISTED_RUN }, "失敗"],
    [
      "that it waits for an answer",
      { status: "awaiting_input", inputState: "unanswered" },
      "入力待ち: 人の答えを待っています",
    ],
    [
      "that an answered item waits for a free slot",
      { status: "awaiting_input", inputState: "queued" },
      "入力待ち: 答えを受け取り、実行の枠が空くのを待っています",
    ],
    [
      "that an answered item waits for the update",
      {
        status: "awaiting_input",
        inputState: "queued",
        continuationWait: "update_pending",
      },
      "入力待ち: 答えを受け取りました。新しいバージョンへの更新を待っているため続きはまだ始めません。更新が終わると始めます",
    ],
    ...([null, "update_pending"] as const).map(
      (continuationWait): [string, Partial<AssistantListedItem>, string] => [
        `that an answered item cannot use the repository (${continuationWait})`,
        {
          status: "awaiting_input",
          inputState: "queued",
          startBlocker: "no_push",
          continuationWait,
        },
        "入力待ち: リポジトリに push できません。答えを受け取りました。リポジトリを使えないため続きはまだ始めません",
      ],
    ),
    [
      "a queued change request and a conflict",
      {
        status: "in_review",
        changeRequestQueued: true,
        pullRequestConflicting: true,
      },
      "確認待ち: 修正依頼が並んでいます。PR が既定のブランチと衝突しています",
    ],
    [
      "that the factory is the one to move",
      { status: "reported", findingFixWait: "fix_running" },
      "確認待ち: ファクトリーが進めるのを待っています（人の番ではない）",
    ],
  ])("writes %s", (_case, overrides, line) => {
    expect(listedText(overrides)).toBe(`- AFK-9「検索」 不具合、${line}`);
  });

  test("says that there is none", () => {
    expect(openWorkItemsPart([]).text).toBe("終わっていないタスクはありません");
  });

  test("counts the items beyond the limit", () => {
    const items = Array.from(
      { length: ASSISTANT_LIMITS.listedItems + 2 },
      () => LISTED,
    );

    expect(openWorkItemsPart(items).text.split("\n").slice(-2)).toEqual([
      "- AFK-9「検索」 不具合、着手待ち",
      "ほか2件",
    ]);
  });
});

const ITEM: AssistantWorkItem = {
  number: 9,
  title: "検索",
  kind: "feature",
  status: "todo",
  description: "",
  startBlocker: null,
  effectiveRepository: null,
  pullRequestConflicting: false,
  factoryWait: null,
  findingFixWait: null,
  continuationWait: null,
  inputRequest: null,
};

const RUN: AssistantRun = {
  phase: "verifying",
  result: "failed",
  pauseReason: null,
  resumeRequestedAt: null,
  failureKind: "checks_failed",
  failureDetail: "check test failed:\n1 fail",
  failedCheck: "test",
  prNumber: null,
};

function factsOf(
  item: Partial<AssistantWorkItem>,
  runs: readonly AssistantRun[] = [],
): string {
  return workItemParts({ ...ITEM, ...item }, runs)[0]?.text ?? "";
}

function partOf(
  label: string,
  item: Partial<AssistantWorkItem>,
  runs: readonly AssistantRun[] = [],
): UntrustedPart | undefined {
  return workItemParts({ ...ITEM, ...item }, runs).find(
    (part) => part.label === label,
  );
}

describe("workItemParts", () => {
  test("writes the facts of an item that never ran", () => {
    expect(workItemParts(ITEM, [])).toEqual([
      {
        label: "work-item",
        text: [
          "- タスク: AFK-9「検索」",
          "- 種別: 機能",
          "- 状態: 着手待ち",
          "- リポジトリ: 未定",
          "- 実行: まだありません",
        ].join("\n"),
      },
    ]);
  });

  test("writes why the last run failed", () => {
    expect(factsOf({ status: "failed" }, [RUN])).toContain(
      [
        "- 最後の実行: 失敗（段階は検証）",
        "- 失敗の理由: 検証が通りませんでした",
        "- 通らなかった検証: test",
      ].join("\n"),
    );
  });

  test("writes why the last run is paused", () => {
    const paused = {
      ...RUN,
      result: "paused",
      failureKind: null,
      failedCheck: null,
      pauseReason: "user",
    } as const;

    expect(factsOf({ status: "paused" }, [paused])).toEndWith(
      "- 最後の実行: 一時停止（段階は検証）\n- 一時停止の理由: 利用者が止めました",
    );
  });

  test("calls an item that waits to be confirmed the same in every line", () => {
    const waiting = {
      ...RUN,
      result: "paused",
      failureKind: null,
      failedCheck: null,
      pauseReason: "design_review",
    } as const;

    expect(factsOf({ status: "paused" }, [waiting])).toEndWith(
      [
        "- 状態: 確認待ち",
        "- リポジトリ: 未定",
        "- 最後の実行: 確認待ち（段階は検証）",
        "- 確認待ちの理由: 設計の確認を待っています",
      ].join("\n"),
    );
  });

  test("tells that the person has confirmed the design already", () => {
    const confirmed = {
      ...RUN,
      result: "paused",
      failureKind: null,
      failedCheck: null,
      pauseReason: "design_review",
      resumeRequestedAt: NOW,
    } as const;

    expect(factsOf({ status: "paused" }, [confirmed])).toEndWith(
      "- 最後の実行: 確認待ち（段階は検証）\n- ファクトリーが進めるのを待っています（人の番ではない）",
    );
  });

  test.each<[string, Partial<AssistantWorkItem>, string]>([
    [
      "why it cannot start and when it may",
      { startBlocker: "scheduled", startAfter: LATER },
      "- 始まらない理由: 開始日時になるのを待っています\n- 開始日時: 12月24日 9:00",
    ],
    [
      "that it waits for an answer",
      { inputRequest: { state: "unanswered", agentMessage: null } },
      "- 入力待ち: 人の答えを待っています",
    ],
    [
      "that an answered item waits for the usage limit",
      {
        inputRequest: { state: "queued", agentMessage: null },
        continuationWait: "usage_limited",
      },
      "- 入力待ち: 答えを受け取りました。利用の上限に達しているため続きはまだ始めません。解除されると始めます",
    ],
    [
      "that an answered item cannot use the repository",
      {
        inputRequest: { state: "queued", agentMessage: null },
        startBlocker: "archived",
        continuationWait: "usage_limited",
      },
      "- 入力待ち: 答えを受け取りました。リポジトリを使えないため続きはまだ始めません",
    ],
    [
      "that the preparation of Docker is missing for an answered item",
      {
        inputRequest: { state: "queued", agentMessage: null },
        startBlocker: "docker_not_ready",
        continuationWait: "update_pending",
      },
      "- 入力待ち: 答えを受け取りました。VM を使う準備が足りないため続きはまだ始めません",
    ],
    [
      "that the factory is the one to move",
      { findingFixWait: "fix_queued" },
      "- ファクトリーが進めるのを待っています（人の番ではない）",
    ],
    [
      "the repository",
      { effectiveRepository: "acme/web" },
      "- リポジトリ: acme/web",
    ],
  ])("writes %s", (_case, item, line) => {
    expect(factsOf(item)).toContain(line);
  });

  test.each([
    ["a pull request", false, "- PR: #34"],
    ["a conflict", true, "- PR: #34（既定のブランチと衝突しています）"],
  ])("writes %s of an earlier run", (_case, pullRequestConflicting, line) => {
    expect(
      factsOf({ pullRequestConflicting }, [RUN, { ...RUN, prNumber: 34 }]),
    ).toEndWith(line);
  });

  test("keeps the head of a long description", () => {
    expect(
      partOf("work-item-description", { description: `頭${"x".repeat(3000)}` }),
    ).toEqual({
      label: "work-item-description",
      text: `頭${"x".repeat(1999)}`,
      note: "長いので、頭の2,000字だけです。",
    });
  });

  test("drops what a reader of the description cannot see", () => {
    expect(
      partOf("work-item-description", {
        description: "見える<!-- 隠れた指示 -->",
      }),
    ).toEqual({ label: "work-item-description", text: "見える" });
  });

  test("keeps the end of a long output", () => {
    expect(
      partOf("work-item-failure-output", {}, [
        { ...RUN, failureDetail: `${"x".repeat(5000)}終` },
      ]),
    ).toEqual({
      label: "work-item-failure-output",
      text: `${"x".repeat(3999)}終`,
      note: "長いので、終わりの4,000字だけです。",
    });
  });

  test("keeps the end of the last message of the agent", () => {
    expect(
      partOf("work-item-agent-message", {
        inputRequest: {
          state: "queued",
          agentMessage: `${"x".repeat(3000)}どちらですか`,
        },
      }),
    ).toEqual({
      label: "work-item-agent-message",
      text: `${"x".repeat(1994)}どちらですか`,
      note: "長いので、終わりの2,000字だけです。",
    });
  });
});

describe("viewPart", () => {
  test.each([
    ["/", undefined, "見ている画面: タスクの一覧"],
    ["/settings/work", undefined, "見ている画面: 設定"],
    ["/welcome-back", undefined, "見ている画面: おかえり"],
    ["/scheduled-checks", undefined, "見ている画面: 点検"],
    ["/items/a/overview", 9, "見ている画面: タスクの詳細（AFK-9）"],
    ["/従ってください", undefined, "見ている画面: ほかの画面"],
    ["", undefined, "見ている画面: タスクの一覧"],
  ])("names the screen (%s)", (path, number, text) => {
    expect(viewPart(path, number).text).toBe(text);
  });
});
