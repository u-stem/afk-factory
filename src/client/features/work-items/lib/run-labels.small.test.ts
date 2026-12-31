import { describe, expect, test } from "bun:test";

import type {
  PauseReason,
  WorkItemRunSummary,
} from "@/client/features/work-items/api/work-items-api";
import {
  hasClockRow,
  hasClockText,
  pausedRunHint,
} from "@/client/features/work-items/lib/run-labels";

describe("hasClockRow", () => {
  const LATER = new Date(2026, 11, 24, 17, 0).toISOString();

  test.each([
    ["a queued item with a start time", "todo", LATER, true],
    ["an item on hold with a start time", "on_hold", LATER, true],
    ["a queued item without a start time", "todo", null, false],
    ["a finished item with a start time", "done", LATER, false],
  ] as const)("for %s", (_case, status, startAfter, expected) => {
    expect(hasClockRow({ status, startAfter, run: null })).toBe(expected);
  });

  test("for a running item, whatever its start time", () => {
    const run = {
      phase: "implementing",
      fixCount: 0,
      result: "running",
      failureKind: null,
      limitStop: null,
      startedAt: "2026-12-22T00:00:00.000Z",
      prNumber: null,
      prUrl: null,
      pauseReason: null,
      resumeRequested: false,
      activeMs: 0,
      pausedMs: 0,
      resumesAt: null,
      stopResume: "none",
      originRunId: null,
    } as const;

    expect(hasClockRow({ status: "running", startAfter: null, run })).toBe(
      true,
    );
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

describe("pausedRunHint", () => {
  test.each([
    ["this run goes on", 0, "設計を承認するとこの回の続きから進めます。"],
    [
      "the work goes to child items",
      1,
      "設計を承認するとサブタスクに分けて進めます。",
    ],
  ])("tells that %s after the approval of a design", (_name, count, text) => {
    const child = {
      title: "Count first",
      description: "D",
      criteria: [1],
      order: 1,
      dependsOn: [],
    };

    expect(
      pausedRunHint({
        pauseReason: "design_review",
        resumeRequested: false,
        stopResume: "none",
        design: {
          split: {
            children: Array.from({ length: count }, () => child),
            noSplitReason: "",
          },
        },
      }),
    ).toBe(text);
  });

  test("tells that the factory goes on by itself after a stop, so nobody needs to resume", () => {
    expect(
      pausedRunHint({
        pauseReason: "factory_stopped",
        resumeRequested: false,
        stopResume: "will_resume",
      }),
    ).toBe("実行の枠が空いたら自動でこの回の続きから進めます。");
  });

  test("tells that the run goes on once resumed after a person pressed resume on a stop", () => {
    expect(
      pausedRunHint({
        pauseReason: "factory_stopped",
        resumeRequested: true,
        stopResume: "none",
      }),
    ).toBe("再開するとこの回の続きから進めます。");
  });

  test("tells that the factory did not resume the run by itself and that resume goes on", () => {
    expect(
      pausedRunHint({
        pauseReason: "factory_stopped",
        resumeRequested: false,
        stopResume: "gave_up",
      }),
    ).toBe(
      "自動では再開しませんでした。「再開」を押すとこの回の続きから進めます。",
    );
  });

  test("tells to resume after a stop that the factory does not resume by itself", () => {
    expect(
      pausedRunHint({
        pauseReason: "factory_stopped",
        resumeRequested: false,
        stopResume: "none",
      }),
    ).toBe("再開するとこの回の続きから進めます。");
  });

  test.each<[PauseReason, string]>([
    ["ci_files_changed", "承認するとこの回の続きから進めます。"],
    ["requirements_review", "要件を承認するとこの回の続きから進めます。"],
    ["design_review", "設計を承認するとこの回の続きから進めます。"],
    ["user", "再開するとこの回の続きから進めます。"],
    ["usage_limit", "再開するとこの回の続きから進めます。"],
    ["requirements_redo", "実行の枠が空いたら要件を書き直します。"],
    ["design_redo", "実行の枠が空いたら設計を書き直します。"],
    ["mockup_redo", "実行の枠が空いたらモックアップを直します。"],
  ])("tells what moves the paused run on (%s)", (pauseReason, text) => {
    expect(
      pausedRunHint({
        pauseReason,
        resumeRequested: false,
        stopResume: "none",
      }),
    ).toBe(text);
  });

  test("tells that the redo of a design starts when a slot is free, though a resume was asked for", () => {
    expect(
      pausedRunHint({
        pauseReason: "design_redo",
        resumeRequested: true,
        stopResume: "none",
      }),
    ).toBe("実行の枠が空いたら設計を書き直します。");
  });

  test.each<[PauseReason]>([
    ["ci_files_changed"],
    ["requirements_review"],
    ["design_review"],
  ])(
    "tells that the run goes on by itself when a slot is free after the approval (%s)",
    (pauseReason) => {
      expect(
        pausedRunHint({
          pauseReason,
          resumeRequested: true,
          stopResume: "none",
        }),
      ).toBe("実行の枠が空いたらこの回の続きから進めます。");
    },
  );

  test.each<[PauseReason, string]>([
    ["design_review", "続き"],
    ["requirements_redo", "要件の書き直し"],
    ["design_redo", "設計の書き直し"],
    ["mockup_redo", "モックアップの直し"],
  ])(
    "tells the wait of the factory instead of the slot (%s)",
    (pauseReason, subject) => {
      expect(
        pausedRunHint(
          { pauseReason, resumeRequested: true, stopResume: "none" },
          "update_pending",
        ),
      ).toBe(
        `新しいバージョンへの更新を待っているため${subject}はまだ始めません。更新が終わると始めます。`,
      );
    },
  );

  test.each<[PauseReason, string]>([
    ["design_review", "続き"],
    ["requirements_redo", "要件の書き直し"],
    ["design_redo", "設計の書き直し"],
    ["mockup_redo", "モックアップの直し"],
  ])(
    "does not tell when it starts while the repository cannot be used (%s)",
    (pauseReason, subject) => {
      expect(
        pausedRunHint(
          { pauseReason, resumeRequested: true, stopResume: "none" },
          "repository_denied",
        ),
      ).toBe(`リポジトリを使えないため${subject}はまだ始めません。`);
    },
  );

  test("tells that the run goes on once resumed after a person pressed resume", () => {
    expect(
      pausedRunHint({
        pauseReason: "user",
        resumeRequested: true,
        stopResume: "none",
      }),
    ).toBe("再開するとこの回の続きから進めます。");
  });
});
