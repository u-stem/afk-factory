import { describe, expect, test } from "bun:test";

import type {
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import {
  attemptText,
  hasClockText,
  pauseText,
  phaseText,
  progressNoteOf,
  rowNoteOf,
  RUN_RESULT_LABELS,
  stallReasonText,
  startBlockerText,
} from "@/client/features/work-items/lib/run-labels";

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
  overrides: Partial<Pick<WorkItemSummary, "run" | "startBlocker">> = {},
): Pick<WorkItemSummary, "status" | "run" | "startBlocker"> {
  return { status, run: null, startBlocker: null, ...overrides };
}

describe("phaseText", () => {
  test.each([
    ["preparing", "準備"],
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

describe("attemptText", () => {
  test("counts the attempt", () => {
    expect(attemptText(1)).toBe("1 回目");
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

describe("startBlockerText", () => {
  test("tells why the factory cannot start a todo item", () => {
    expect(
      startBlockerText({ status: "todo", startBlocker: "no_product" }),
    ).toBe("プロダクトを選んでください");
  });

  test.each<[string, Parameters<typeof startBlockerText>[0]]>([
    [
      "a todo item the factory can start",
      { status: "todo", startBlocker: null },
    ],
    [
      "an item that is not todo",
      { status: "failed", startBlocker: "no_product" },
    ],
  ])("tells nothing (%s)", (_case, target) => {
    expect(startBlockerText(target)).toBeUndefined();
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

describe("pauseText", () => {
  test.each([
    ["factory_stopped", "ファクトリーが止まりました"],
    ["usage_limit", "利用の上限に達しました"],
  ] as const)("names the reason (%s)", (pauseReason, text) => {
    expect(
      pauseText(
        { pauseReason, resumesAt: null, resumeRequested: false },
        NOW_MS,
      ),
    ).toBe(text);
  });

  test("adds the time the usage limit resets", () => {
    expect(
      pauseText(
        {
          pauseReason: "usage_limit",
          resumesAt: new Date(2026, 11, 4, 9, 5).toISOString(),
          resumeRequested: false,
        },
        NOW_MS,
      ),
    ).toBe("利用の上限に達しました · 9:05 に解除");
  });

  test("says the item waits for the resume after a request", () => {
    expect(
      pauseText(
        { pauseReason: "user", resumesAt: null, resumeRequested: true },
        NOW_MS,
      ),
    ).toBe("再開を待っています");
  });

  test.each([
    ["no pause", null],
    ["a pause by the user", "user"],
  ] as const)("says nothing (%s)", (_case, pauseReason) => {
    expect(
      pauseText(
        { pauseReason, resumesAt: null, resumeRequested: false },
        NOW_MS,
      ),
    ).toBeUndefined();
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

  test("puts the repository reason before the pause reason", () => {
    const paused = item("paused", {
      startBlocker: "no_push",
      run: { ...PAUSED_RUN, pauseReason: "user" },
    });

    expect(stallReasonText(paused, NOW_MS)).toBe(
      "リポジトリに push できません",
    );
  });

  test("tells that a pause by the user waits for the resume", () => {
    const paused = item("paused", {
      run: { ...PAUSED_RUN, pauseReason: "user", resumeRequested: true },
    });

    expect(stallReasonText(paused, NOW_MS)).toBe("再開を待っています");
  });

  test("gives only the pause text for other pauses", () => {
    const paused = item("paused", {
      run: { ...PAUSED_RUN, pauseReason: "factory_stopped" },
    });

    expect(stallReasonText(paused, NOW_MS)).toBe("ファクトリーが止まりました");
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

describe("hasClockText", () => {
  const AT = new Date(2026, 11, 4, 9, 5).toISOString();

  test.each<
    [
      string,
      Pick<WorkItemRunSummary, "result" | "resumesAt" | "resumeRequested">,
      boolean,
    ]
  >([
    [
      "running",
      { result: "running", resumesAt: null, resumeRequested: false },
      true,
    ],
    [
      "paused until a known time",
      { result: "paused", resumesAt: AT, resumeRequested: false },
      true,
    ],
    [
      "paused until a known time with a resume requested",
      { result: "paused", resumesAt: AT, resumeRequested: true },
      false,
    ],
    [
      "paused without a time",
      { result: "paused", resumesAt: null, resumeRequested: false },
      false,
    ],
    [
      "failed",
      { result: "failed", resumesAt: null, resumeRequested: false },
      false,
    ],
  ])("says whether the text follows the clock (%s)", (_case, run, expected) => {
    expect(hasClockText(run)).toBe(expected);
  });
});

describe("repository reasons", () => {
  test.each([
    ["not found", "not_found", "リポジトリが見つかりません"],
    [
      "outside",
      "owner_outside",
      "リポジトリが、あなたか所属する組織の下にありません",
    ],
    ["no push", "no_push", "リポジトリに push できません"],
    ["archived", "archived", "リポジトリがアーカイブされています"],
  ] as const)(
    "names the reason of a todo item (%s)",
    (_case, startBlocker, text) => {
      expect(startBlockerText({ status: "todo", startBlocker })).toBe(text);
    },
  );

  test("names the reason of a paused item", () => {
    expect(
      startBlockerText({ status: "paused", startBlocker: "no_push" }),
    ).toBe("リポジトリに push できません");
  });

  test("puts the reason of a paused item in its row", () => {
    expect(
      rowNoteOf(
        { status: "paused", run: null, startBlocker: "no_push" },
        undefined,
        0,
      ),
    ).toEqual({ kind: "text", text: "リポジトリに push できません" });
  });
});
