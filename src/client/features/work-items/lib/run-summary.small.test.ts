import { describe, expect, test } from "bun:test";

import type {
  RunPhase,
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  costText,
  currentRunOf,
  currentStep,
  elapsedMs,
  type RunStep,
  showsRunHistory,
  stepState,
  timeText,
} from "@/client/features/work-items/lib/run-summary";

const MINUTE_MS = 60_000;

type StepState = ReturnType<typeof stepState>;

describe("currentStep", () => {
  test.each<[RunPhase, RunStep]>([
    ["preparing", "preparing"],
    ["implementing", "implementing"],
    ["verifying", "verifying"],
    ["fixing", "verifying"],
    ["publishing", "publishing"],
  ])("places the phase among the steps (%s)", (phase, expected) => {
    expect(currentStep(phase)).toBe(expected);
  });
});

describe("stepState", () => {
  test.each<[string, RunStep, RunPhase, RunResult, StepState]>([
    ["earlier step", "preparing", "verifying", "running", "done"],
    ["the step itself", "verifying", "verifying", "running", "current"],
    ["later step", "publishing", "verifying", "running", "upcoming"],
    ["fixing counts as verifying", "verifying", "fixing", "running", "current"],
    ["step after fixing", "publishing", "fixing", "running", "upcoming"],
  ])(
    "orders the steps of a running run (%s)",
    (_case, step, phase, result, expected) => {
      expect(stepState(step, { phase, result })).toBe(expected);
    },
  );

  test.each<[string, RunStep, StepState]>([
    ["earlier step", "preparing", "done"],
    ["step where it stopped", "implementing", "current"],
    ["later step", "verifying", "upcoming"],
  ])(
    "marks the step where a failed run stopped (%s)",
    (_case, step, expected) => {
      expect(stepState(step, { phase: "implementing", result: "failed" })).toBe(
        expected,
      );
    },
  );

  test.each<RunStep>(["preparing", "implementing", "verifying", "publishing"])(
    "treats every step of a succeeded run as done (%s)",
    (step) => {
      expect(
        stepState(step, { phase: "publishing", result: "succeeded" }),
      ).toBe("done");
    },
  );
});

describe("elapsedMs", () => {
  test("counts from the start while running", () => {
    const run = {
      result: "running" as const,
      startedAt: "2026-12-04T01:00:00.000Z",
      activeMs: 5 * MINUTE_MS,
    };

    const elapsed = elapsedMs(run, Date.parse("2026-12-04T01:12:00.000Z"));

    expect(elapsed).toBe(12 * MINUTE_MS);
  });

  test.each<RunResult>(["succeeded", "failed"])(
    "uses the active time once the run has ended (%s)",
    (result) => {
      const run = {
        result,
        startedAt: "2026-12-04T01:00:00.000Z",
        activeMs: 5 * MINUTE_MS,
      };

      const elapsed = elapsedMs(run, Date.parse("2026-12-04T03:00:00.000Z"));

      expect(elapsed).toBe(5 * MINUTE_MS);
    },
  );
});

describe("currentRunOf", () => {
  const runs = [{ attempt: 2 }, { attempt: 1 }];

  test.each<WorkItemStatus>([
    "running",
    "in_review",
    "failed",
    "done",
    "canceled",
  ])("picks the newest run (%s)", (status) => {
    expect(currentRunOf(status, runs)).toEqual({ attempt: 2 });
  });

  test("has no current run while the item waits again", () => {
    expect(currentRunOf("todo", runs)).toBeUndefined();
  });

  test("has no current run before the first run", () => {
    expect(currentRunOf("running", [])).toBeUndefined();
  });
});

describe("showsRunHistory", () => {
  test.each<[string, readonly { readonly result: RunResult }[], boolean]>([
    ["no runs", [], false],
    ["only the first run, still running", [{ result: "running" }], false],
    ["one ended run", [{ result: "failed" }], true],
    ["one succeeded run", [{ result: "succeeded" }], true],
    ["two runs", [{ result: "running" }, { result: "failed" }], true],
  ])(
    "shows the history when there is a past to show (%s)",
    (_case, runs, expected) => {
      expect(showsRunHistory(runs)).toBe(expected);
    },
  );
});

describe("timeText", () => {
  test.each([
    ["limit under an hour", 12, 45, "12 分 / 45 分"],
    ["limit of whole hours", 12, 60, "12 分 / 1 時間"],
    ["both over an hour", 65, 90, "1 時間 5 分 / 1 時間 30 分"],
  ])(
    "writes the time and the limit in the same units (%s)",
    (_case, elapsedMinutes, limitMinutes, expected) => {
      expect(timeText(elapsedMinutes * MINUTE_MS, limitMinutes)).toBe(expected);
    },
  );

  test("leaves out the limit when it is unknown", () => {
    expect(timeText(12 * MINUTE_MS, undefined)).toBe("12 分");
  });
});

describe("costText", () => {
  test("adds the budget", () => {
    expect(costText(1.234, 10)).toBe("$1.23 / $10.00");
  });

  test("leaves out the budget when it is unknown", () => {
    expect(costText(1.234, undefined)).toBe("$1.23");
  });
});
