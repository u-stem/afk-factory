import { describe, expect, test } from "bun:test";

import type {
  PauseReason,
  WorkItemRunSummary,
} from "@/client/features/work-items/api/work-items-api";
import {
  attemptText,
  hasClockText,
  pausedRunHint,
  SECTION_LABELS,
} from "@/client/features/work-items/lib/run-labels";

describe("attemptText", () => {
  test("counts the attempt", () => {
    expect(attemptText(1)).toBe("1 回目");
  });
});

describe("SECTION_LABELS", () => {
  test("names the section of the items that wait for input", () => {
    expect(SECTION_LABELS.awaiting_input).toBe("入力待ち");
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
  test.each<[PauseReason, string]>([
    ["ci_files_changed", "承認するとこの回の続きから進めます。"],
    ["requirements_review", "要件を承認するとこの回の続きから進めます。"],
    ["design_review", "設計を承認するとこの回の続きから進めます。"],
    ["user", "再開するとこの回の続きから進めます。"],
    ["usage_limit", "再開するとこの回の続きから進めます。"],
    ["requirements_redo", "実行の枠が空いたら要件を書き直します。"],
    ["design_redo", "実行の枠が空いたら設計を書き直します。"],
  ])("tells what moves the paused run on (%s)", (pauseReason, text) => {
    expect(pausedRunHint({ pauseReason, resumeRequested: false })).toBe(text);
  });

  test("tells that the redo of a design starts when a slot is free, though a resume was asked for", () => {
    expect(
      pausedRunHint({ pauseReason: "design_redo", resumeRequested: true }),
    ).toBe("実行の枠が空いたら設計を書き直します。");
  });

  test.each<[PauseReason]>([
    ["ci_files_changed"],
    ["requirements_review"],
    ["design_review"],
  ])(
    "tells that the run goes on by itself when a slot is free after the approval (%s)",
    (pauseReason) => {
      expect(pausedRunHint({ pauseReason, resumeRequested: true })).toBe(
        "実行の枠が空いたらこの回の続きから進めます。",
      );
    },
  );

  test("tells that the run goes on once resumed after a person pressed resume", () => {
    expect(pausedRunHint({ pauseReason: "user", resumeRequested: true })).toBe(
      "再開するとこの回の続きから進めます。",
    );
  });
});
