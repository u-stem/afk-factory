import { describe, expect, test } from "bun:test";

import type {
  FailureKind,
  PauseReason,
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
} from "@/shared/api-types";
import { CI_PAUSE_TEXTS } from "@/shared/run-failure-text";
import {
  FAILURE_LABELS,
  hasStallReason,
  phaseText,
  progressNoteOf,
  rowNoteOf,
  RUN_RESULT_LABELS,
  stallReasonText,
} from "@/shared/run-labels";

const RUN: WorkItemRunSummary = {
  phase: "implementing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  startedAt: "2026-12-04T01:00:00.000Z",
  prNumber: null,
  prUrl: null,
  pauseReason: null,
  resumeRequested: false,
  activeMs: 0,
  pausedMs: 0,
  resumesAt: null,
};

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW_MS = new Date(2026, 11, 4, 8, 30).getTime();

function item(
  status: WorkItemStatus,
  overrides: Partial<
    Pick<WorkItemSummary, "run" | "startBlocker" | "preparation">
  > = {},
): Pick<WorkItemSummary, "status" | "run" | "startBlocker" | "preparation"> {
  return {
    status,
    run: null,
    startBlocker: null,
    preparation: null,
    ...overrides,
  };
}

describe("phaseText", () => {
  test.each([
    ["preparing", "準備"],
    ["drafting", "案作り"],
    ["implementing", "実装"],
    ["verifying", "検証"],
    ["publishing", "PR"],
  ] as const)("names the phase (%s)", (phase, expected) => {
    expect(phaseText(phase, 0, 2)).toBe(expected);
  });

  test("adds the count and the limit while fixing", () => {
    expect(phaseText("fixing", 1, 2)).toBe("直し 1/2");
  });

  test("adds only the count while fixing when the limit is unknown", () => {
    expect(phaseText("fixing", 1, undefined)).toBe("直し 1");
  });
});

describe("RUN_RESULT_LABELS", () => {
  test.each([
    ["running", "進行中"],
    ["succeeded", "成功"],
    ["failed", "失敗"],
    ["paused", "一時停止"],
    ["canceled", "中止"],
  ] as const)("names the result (%s)", (result, expected) => {
    expect(RUN_RESULT_LABELS[result]).toBe(expected);
  });
});

describe("rowNoteOf", () => {
  test("shows the phase and the start of a running item", () => {
    const running = item("running", {
      run: { ...RUN, phase: "fixing", fixCount: 2 },
    });

    expect(rowNoteOf(running, 3, NOW_MS)).toEqual({
      kind: "progress",
      phase: "直し 2/3",
      activeSinceMs: Date.parse(RUN.startedAt),
    });
  });

  test("starts the time of a resumed run after its pauses", () => {
    expect(
      rowNoteOf(
        item("running", { run: { ...RUN, pausedMs: 60_000 } }),
        2,
        NOW_MS,
      ),
    ).toMatchObject({ activeSinceMs: Date.parse(RUN.startedAt) + 60_000 });
  });

  test("links the pull request of an item in review", () => {
    const inReview = item("in_review", {
      run: {
        ...RUN,
        result: "succeeded",
        prNumber: 34,
        prUrl: "https://github.com/example/repo/pull/34",
      },
    });

    expect(rowNoteOf(inReview, 2, NOW_MS)).toEqual({
      kind: "pull_request",
      text: "PR #34",
      url: "https://github.com/example/repo/pull/34",
    });
  });

  test.each([
    ["setup_failed", "準備のコマンドが通りませんでした"],
    ["checks_failed", "検証が通りませんでした"],
    ["missing_trailer", "Co-Authored-By の行がないコミットが残りました"],
    ["no_commits", "エージェントが何もコミットしませんでした"],
    ["time_exceeded", "時間の上限に達しました"],
    ["budget_exceeded", "金額の上限に達しました"],
    [
      "extension_mismatch",
      "エージェントが読んだ拡張が、渡したものと違いました",
    ],
    ["agent_error", "エージェントが途中で止まりました"],
    ["leak_found", "push する変更に、秘密の値が見つかりました"],
    ["leak_scan_failed", "秘密の値の走査ができませんでした"],
    ["publish_failed", "push か PR の作成が通りませんでした"],
    ["worktree_missing", "再開する作業のフォルダが見つかりませんでした"],
  ] as const)("tells why a failed item failed (%s)", (failureKind, text) => {
    const failed = item("failed", {
      run: { ...RUN, result: "failed", failureKind },
    });

    expect(rowNoteOf(failed, 2, NOW_MS)).toEqual({ kind: "text", text });
  });

  test.each([
    ["no_product", "プロダクトを選んでください"],
    ["no_repository", "プロダクトにリポジトリがありません"],
    ["repository_not_chosen", "リポジトリを選んでください"],
    ["missing_config", ".afk-factory/config.json がありません"],
    ["invalid_config", ".afk-factory/config.json の形が正しくありません"],
    ["not_found", "リポジトリが見つかりません"],
    ["owner_outside", "リポジトリが、あなたか所属する組織の下にありません"],
    ["no_push", "リポジトリに push できません"],
    ["archived", "リポジトリがアーカイブされています"],
    ["ci_exposure", "CI の設定を確かめてください"],
    ["config_awaiting_approval", "設定の案を確かめてください"],
  ] as const)(
    "tells why the factory cannot start a todo item (%s)",
    (startBlocker, text) => {
      const blocked = item("todo", { startBlocker });

      expect(rowNoteOf(blocked, 2, NOW_MS)).toEqual({ kind: "text", text });
    },
  );

  test.each([
    ["a todo item the factory can start", item("todo")],
    ["an on-hold item", item("on_hold")],
    ["a running item without a run", item("running")],
    ["an item in review without a run", item("in_review")],
    [
      "an item in review without a pull request number",
      item("in_review", {
        run: { ...RUN, prUrl: "https://github.com/example/repo/pull/34" },
      }),
    ],
    [
      "an item in review without a pull request URL",
      item("in_review", { run: { ...RUN, prNumber: 34 } }),
    ],
    ["a failed item without a run", item("failed")],
    ["a failed item without a failure kind", item("failed", { run: RUN })],
    ["a done item without a pull request", item("done", { run: RUN })],
    [
      "a done item with a pull request",
      item("done", {
        run: {
          ...RUN,
          result: "succeeded",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      }),
    ],
    [
      "a canceled item with a pull request",
      item("canceled", {
        run: {
          ...RUN,
          result: "canceled",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      }),
    ],
    ["a canceled item without a run", item("canceled")],
  ])("adds nothing (%s)", (_case, target) => {
    expect(rowNoteOf(target, 2, NOW_MS)).toBeUndefined();
  });
});

describe("rowNoteOf for paused items", () => {
  const PAUSED_RUN = { ...RUN, result: "paused" as const };

  test.each<[string, Partial<WorkItemRunSummary>, number | undefined, string]>([
    ["implementing", { phase: "implementing" }, 2, "実装 · 8 分"],
    ["fixing", { phase: "fixing", fixCount: 1 }, 2, "直し 1/2 · 8 分"],
    [
      "fixing with an unknown limit",
      { phase: "fixing", fixCount: 1 },
      undefined,
      "直し 1 · 8 分",
    ],
  ])(
    "gives only the stage and the active time to a pause by the user (%s)",
    (_case, run, fixLimit, text) => {
      expect(
        rowNoteOf(
          item("paused", {
            run: {
              ...PAUSED_RUN,
              ...run,
              pauseReason: "user",
              activeMs: 8 * 60_000,
            },
          }),
          fixLimit,
          NOW_MS,
        ),
      ).toEqual({ kind: "text", text });
    },
  );

  test.each<[string, Partial<WorkItemRunSummary>, string]>([
    [
      "usage limit",
      {
        pauseReason: "usage_limit",
        resumesAt: new Date(2026, 11, 4, 9, 5).toISOString(),
      },
      "利用の上限に達しました · 9:05 に解除",
    ],
    [
      "factory stopped",
      { pauseReason: "factory_stopped" },
      "ファクトリーが止まりました",
    ],
    [
      "CI files changed",
      { pauseReason: "ci_files_changed" },
      "ワークフローの変更を確かめてください",
    ],
    [
      "CI exposure",
      { pauseReason: "ci_exposure" },
      "CI の設定を確かめてください",
    ],
    [
      "resume requested",
      { pauseReason: "user", resumeRequested: true },
      "再開を待っています",
    ],
  ])("adds only the pause text (%s)", (_case, run, text) => {
    expect(
      rowNoteOf(
        item("paused", { run: { ...PAUSED_RUN, ...run, activeMs: 60_000 } }),
        2,
        NOW_MS,
      ),
    ).toEqual({ kind: "text", text });
  });

  test("puts the repository reason in the row of an item without a run", () => {
    expect(
      rowNoteOf(item("paused", { startBlocker: "no_push" }), undefined, 0),
    ).toEqual({ kind: "text", text: "リポジトリに push できません" });
  });

  test("adds nothing without a run", () => {
    expect(rowNoteOf(item("paused"), 2, NOW_MS)).toBeUndefined();
  });

  test("adds nothing without a pause reason", () => {
    expect(
      rowNoteOf(item("paused", { run: PAUSED_RUN }), 2, NOW_MS),
    ).toBeUndefined();
  });
});

describe("progressNoteOf", () => {
  test("gives the phase and the start of a running item", () => {
    const running = item("running", {
      run: { ...RUN, phase: "fixing", fixCount: 1, pausedMs: 60_000 },
    });

    expect(progressNoteOf(running, 2)).toEqual({
      phase: "直し 1/2",
      activeSinceMs: Date.parse(RUN.startedAt) + 60_000,
    });
  });

  test.each([
    ["a running item without a run", item("running")],
    ["a paused item", item("paused", { run: { ...RUN, result: "paused" } })],
    [
      "an item in review",
      item("in_review", { run: { ...RUN, result: "succeeded" } }),
    ],
  ])("gives nothing (%s)", (_case, target) => {
    expect(progressNoteOf(target, 2)).toBeUndefined();
  });
});

describe("stallReasonText", () => {
  const PAUSED_RUN = { ...RUN, result: "paused" as const };

  test("tells why a failed item failed", () => {
    const failed = item("failed", {
      run: { ...RUN, result: "failed", failureKind: "checks_failed" },
    });

    expect(stallReasonText(failed, NOW_MS)).toBe("検証が通りませんでした");
  });

  test("tells why the factory cannot start a todo item", () => {
    const blocked = item("todo", { startBlocker: "missing_config" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      ".afk-factory/config.json がありません",
    );
  });

  test.each<[string, NonNullable<WorkItemSummary["preparation"]>, string]>([
    ["drafting", { kind: "drafting", queued: false }, "設定の案を作っています"],
    [
      "queued",
      { kind: "drafting", queued: true },
      "設定の案を作る順番を待っています",
    ],
    [
      "verify queued",
      { kind: "verify_queued" },
      "設定の案を確かめる順番を待っています",
    ],
    ["verifying", { kind: "verifying" }, "設定のコマンドを流しています"],
    [
      "in review",
      { kind: "in_review", prNumber: 12 },
      "設定の PR #12 の確認を待っています",
    ],
    ["dismissed", { kind: "dismissed" }, "設定の案をやめました"],
    ["failed", { kind: "failed" }, "設定の案を作れませんでした"],
    [
      "config missing",
      { kind: "config_missing" },
      "設定のファイルがありません",
    ],
  ])(
    "tells what the preparation is doing when the config is missing (%s)",
    (_case, preparation, text) => {
      const blocked = item("todo", {
        startBlocker: "missing_config",
        preparation,
      });

      expect(stallReasonText(blocked, NOW_MS)).toBe(text);
    },
  );

  test("tells that the config file is already there for a setup item", () => {
    const blocked = item("todo", { startBlocker: "config_present" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "設定のファイルは、もうあります",
    );
  });

  test("tells that another setup item of the repository is in progress", () => {
    const blocked = item("todo", { startBlocker: "setup_in_progress" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "このリポジトリの初期設定が、もう進んでいます",
    );
  });

  test("leaves the preparation out when the blocker is another one", () => {
    const blocked = item("todo", {
      startBlocker: "invalid_config",
      preparation: { kind: "drafting", queued: false },
    });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      ".afk-factory/config.json の形が正しくありません",
    );
  });

  test("puts the repository reason before the pause reason", () => {
    const paused = item("paused", {
      startBlocker: "no_push",
      run: { ...PAUSED_RUN, pauseReason: "user" },
    });

    expect(stallReasonText(paused, NOW_MS)).toBe(
      "リポジトリに push できません",
    );
  });

  test("puts the failure before a start blocker", () => {
    const failed = item("failed", {
      startBlocker: "no_product",
      run: { ...RUN, result: "failed", failureKind: "checks_failed" },
    });

    expect(stallReasonText(failed, NOW_MS)).toBe("検証が通りませんでした");
  });

  test.each<[string, Partial<WorkItemRunSummary>, string]>([
    [
      "factory stopped",
      { pauseReason: "factory_stopped" },
      "ファクトリーが止まりました",
    ],
    [
      "a setup draft that waits for an approval",
      { pauseReason: "draft_approval" },
      "設定の案を確かめてください",
    ],
    [
      "a setup draft that was approved and waits for the resume",
      { pauseReason: "draft_approval", resumeRequested: true },
      "再開を待っています",
    ],
    [
      "usage limit without a reset time",
      { pauseReason: "usage_limit" },
      "利用の上限に達しました",
    ],
    [
      "usage limit with a reset time",
      {
        pauseReason: "usage_limit",
        resumesAt: new Date(2026, 11, 4, 9, 5).toISOString(),
      },
      "利用の上限に達しました · 9:05 に解除",
    ],
    [
      "a pause by the user with a resume requested",
      { pauseReason: "user", resumeRequested: true },
      "再開を待っています",
    ],
  ])("tells why a paused item stopped (%s)", (_case, run, text) => {
    const paused = item("paused", { run: { ...PAUSED_RUN, ...run } });

    expect(stallReasonText(paused, NOW_MS)).toBe(text);
  });

  test.each([
    ["a running item", item("running", { run: RUN })],
    [
      "an item in review",
      item("in_review", {
        run: {
          ...RUN,
          result: "succeeded",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      }),
    ],
    ["a done item", item("done")],
    ["a canceled item", item("canceled")],
    ["an on-hold item", item("on_hold")],
    ["a todo item the factory can start", item("todo")],
    ["a failed item without a run", item("failed")],
    ["a failed item without a failure kind", item("failed", { run: RUN })],
    [
      "a failed item with only a start blocker",
      item("failed", { startBlocker: "no_product" }),
    ],
    ["a paused item without a run", item("paused")],
    [
      "a paused item without a pause reason",
      item("paused", { run: PAUSED_RUN }),
    ],
    [
      "an item the user paused",
      item("paused", {
        run: { ...PAUSED_RUN, pauseReason: "user", activeMs: 8 * 60_000 },
      }),
    ],
  ])("tells nothing (%s)", (_case, target) => {
    expect(stallReasonText(target, NOW_MS)).toBeUndefined();
  });
});

describe("hasStallReason", () => {
  const PAUSED = { ...RUN, result: "paused" as const };

  test.each<[string, ReturnType<typeof item>]>([
    [
      "a failed item with a failure kind",
      item("failed", {
        run: { ...RUN, result: "failed", failureKind: "checks_failed" },
      }),
    ],
    [
      "a paused item the factory stopped",
      item("paused", { run: { ...PAUSED, pauseReason: "factory_stopped" } }),
    ],
    [
      "a paused item whose resume was requested",
      item("paused", {
        run: { ...PAUSED, pauseReason: "user", resumeRequested: true },
      }),
    ],
    [
      "a paused item the repository cannot resume",
      item("paused", {
        startBlocker: "no_push",
        run: { ...PAUSED, pauseReason: "user" },
      }),
    ],
    [
      "a todo item with a start blocker",
      item("todo", { startBlocker: "no_product" }),
    ],
  ])("is true for %s", (_case, target) => {
    expect(hasStallReason(target)).toBe(true);
  });

  test.each<[string, ReturnType<typeof item>]>([
    ["a todo item the factory can start", item("todo")],
    ["a running item", item("running", { run: RUN })],
    [
      "an item the user paused",
      item("paused", { run: { ...PAUSED, pauseReason: "user" } }),
    ],
    ["a failed item without a run", item("failed")],
    ["a done item", item("done")],
    [
      "an on-hold item with a stale start blocker",
      item("on_hold", { startBlocker: "no_product" }),
    ],
  ])("is false for %s", (_case, target) => {
    expect(hasStallReason(target)).toBe(false);
  });
});

describe("the time zone of the release time", () => {
  const now = Date.parse("2026-12-07T03:30:00.000Z");
  const paused = item("paused", {
    run: {
      ...RUN,
      result: "paused",
      pauseReason: "usage_limit",
      resumesAt: "2026-12-07T05:05:00.000Z",
    },
  });

  test.each([
    ["Tokyo", "Asia/Tokyo", "利用の上限に達しました · 14:05 に解除"],
    ["UTC", "UTC", "利用の上限に達しました · 5:05 に解除"],
  ])(
    "writes the release time in the given time zone (%s)",
    (_case, zone, text) => {
      expect(stallReasonText(paused, now, zone)).toBe(text);
    },
  );
});

// 文の表と、サーバーの種類の並びが、過不足なく同じかを確かめるための、キーの一覧。
// 型の注釈が、足りないキーと余分なキーの両方を、型検査で見つける。
const FAILURE_KINDS: Record<FailureKind, true> = {
  setup_failed: true,
  checks_failed: true,
  missing_trailer: true,
  no_commits: true,
  time_exceeded: true,
  budget_exceeded: true,
  extension_mismatch: true,
  agent_error: true,
  leak_found: true,
  leak_scan_failed: true,
  publish_failed: true,
  worktree_missing: true,
  invalid_draft: true,
  no_checks: true,
  config_exists: true,
};

const CI_PAUSE_REASONS: Record<
  Extract<PauseReason, "ci_files_changed" | "ci_exposure">,
  true
> = {
  ci_exposure: true,
  ci_files_changed: true,
};

describe("the shared texts", () => {
  test("have a failure sentence for every failure kind and no other", () => {
    expect(Object.keys(FAILURE_LABELS).sort()).toEqual(
      Object.keys(FAILURE_KINDS).sort(),
    );
  });

  test("have a pause sentence for every CI pause reason and no other", () => {
    expect(Object.keys(CI_PAUSE_TEXTS).sort()).toEqual(
      Object.keys(CI_PAUSE_REASONS).sort(),
    );
  });
});
