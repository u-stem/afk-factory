import { describe, expect, test } from "bun:test";

import {
  HUMAN_TURN_KINDS,
  type HumanTurnKind,
  humanTurnOf,
  type HumanTurnSource,
} from "@/server/domain/human-turn";
import type { PauseReason } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

// 人の番になる条件を、1つずつ外した、何もないタスク。
function source(overrides: Partial<HumanTurnSource> = {}): HumanTurnSource {
  return {
    status: "todo",
    postMergeProblem: null,
    findingFixWait: null,
    factoryWait: null,
    inputState: null,
    stopResume: "none",
    run: null,
    ...overrides,
  };
}

function paused(
  pauseReason: PauseReason | null,
  overrides: Partial<HumanTurnSource> = {},
): HumanTurnSource {
  return source({
    status: "paused",
    run: { pauseReason, resumeRequestedAt: null },
    ...overrides,
  });
}

describe("humanTurnOf by status", () => {
  test.each<[WorkItemStatus, HumanTurnKind | null]>([
    ["in_review", "pull_request"],
    ["reported", "report"],
    ["awaiting_input", "question"],
    ["failed", "failure"],
    ["todo", null],
    ["running", null],
    ["on_hold", null],
    ["done", null],
    ["canceled", null],
    ["merge_checking", null],
  ])("answers %s with %p", (status, expected) => {
    expect(humanTurnOf(source({ status }))).toBe(expected);
  });
});

describe("humanTurnOf for a review result", () => {
  test("is not a turn while the findings are being fixed", () => {
    expect(
      humanTurnOf(
        source({ status: "reported", findingFixWait: "fix_running" }),
      ),
    ).toBeNull();
  });
});

describe("humanTurnOf for a question", () => {
  test("is a turn while the answer is waited for", () => {
    expect(
      humanTurnOf(
        source({ status: "awaiting_input", inputState: "unanswered" }),
      ),
    ).toBe("question");
  });

  test("is not a turn after the person answered", () => {
    expect(
      humanTurnOf(source({ status: "awaiting_input", inputState: "queued" })),
    ).toBeNull();
  });
});

describe("humanTurnOf after the merge", () => {
  test.each(["ci_failed", "ci_pending"] as const)(
    "is a turn for %s",
    (postMergeProblem) => {
      expect(
        humanTurnOf(source({ status: "merge_checking", postMergeProblem })),
      ).toBe("post_merge");
    },
  );
});

describe("humanTurnOf for a pause", () => {
  test.each([
    "ci_files_changed",
    "requirements_review",
    "design_review",
  ] as const)("waits for the person to approve %s", (reason) => {
    expect(humanTurnOf(paused(reason))).toBe("approval");
  });

  test.each([
    "user",
    "usage_limit",
    "requirements_redo",
    "design_redo",
    "mockup_redo",
  ] as const)("is not a turn for %s", (reason) => {
    expect(humanTurnOf(paused(reason))).toBeNull();
  });

  test("is not a turn after the person asked to resume", () => {
    expect(
      humanTurnOf(
        source({
          status: "paused",
          run: {
            pauseReason: "ci_files_changed",
            resumeRequestedAt: new Date("2026-12-20T00:00:00.000Z"),
          },
        }),
      ),
    ).toBeNull();
  });

  test("is not a turn when the factory resumes a stop by itself", () => {
    expect(
      humanTurnOf(paused("factory_stopped", { stopResume: "will_resume" })),
    ).toBeNull();
  });

  test("is a turn when the factory gave up resuming a stop", () => {
    expect(
      humanTurnOf(paused("factory_stopped", { stopResume: "gave_up" })),
    ).toBe("failure");
  });

  test("is a turn when auto-run is off and a stop is not resumed", () => {
    expect(humanTurnOf(paused("factory_stopped", { stopResume: "none" }))).toBe(
      "failure",
    );
  });

  test("is a turn when the last run has no reason for the pause", () => {
    expect(humanTurnOf(paused(null))).toBe("failure");
  });

  test("is a turn when the last run has no reason for the pause", () => {
    expect(humanTurnOf(paused(null))).toBe("failure");
  });

  test("is a turn when a paused item has no run to read", () => {
    expect(humanTurnOf(source({ status: "paused" }))).toBe("failure");
  });
});

describe("HUMAN_TURN_KINDS", () => {
  test("lists the kinds in the order the summary shows them", () => {
    expect(HUMAN_TURN_KINDS).toEqual([
      "pull_request",
      "report",
      "question",
      "approval",
      "failure",
      "post_merge",
    ]);
  });
});

describe("a pull request that waits for its review", () => {
  test("is not a turn", () => {
    const turn = humanTurnOf(
      source({
        status: "in_review",
        factoryWait: { reason: "reviewing", reviewNumber: 125 },
      }),
    );

    expect(turn).toBeNull();
  });
});
