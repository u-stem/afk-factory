import { describe, expect, test } from "bun:test";

import type {
  RunPhase,
  RunResult,
} from "@/client/features/work-items/api/work-items-api";
import {
  type RunStage,
  stageProgress,
  stagesOf,
  type StageState,
} from "@/client/features/work-items/lib/run-stages";

// 段階が増えたときの並び。今はサーバーが返さないので、テストでだけ使う。
const LONG_STAGES: readonly RunStage[] = [
  { id: "requirements", label: "要件定義" },
  { id: "design", label: "設計" },
  { id: "preparing", label: "準備" },
  { id: "implementing", label: "実装" },
  { id: "verifying", label: "検証" },
  { id: "publishing", label: "PR" },
  { id: "review", label: "レビュー" },
];

function run(phase: RunPhase, result: RunResult, fixCount = 0) {
  return { phase, result, fixCount };
}

function states(
  phase: RunPhase,
  result: RunResult,
  stages?: readonly RunStage[],
): readonly StageState[] {
  return stageProgress(run(phase, result), 2, stages).stages.map(
    (stage) => stage.state,
  );
}

describe("stageProgress", () => {
  test.each<[RunPhase, readonly StageState[]]>([
    ["preparing", ["current", "upcoming", "upcoming", "upcoming"]],
    ["implementing", ["done", "current", "upcoming", "upcoming"]],
    ["verifying", ["done", "done", "current", "upcoming"]],
    ["fixing", ["done", "done", "current", "upcoming"]],
    ["publishing", ["done", "done", "done", "current"]],
  ])("orders the stages of a running run (%s)", (phase, expected) => {
    expect(states(phase, "running")).toEqual(expected);
  });

  test("marks the stage where a failed run stopped", () => {
    expect(states("implementing", "failed")).toEqual([
      "done",
      "failed",
      "upcoming",
      "upcoming",
    ]);
  });

  test.each([
    ["paused", "paused"],
    ["canceled", "canceled"],
  ] as const)("marks the stage where a %s run stopped", (result, state) => {
    expect(states("verifying", result)).toEqual([
      "done",
      "done",
      state,
      "upcoming",
    ]);
  });

  test("treats every stage of a succeeded run as done", () => {
    expect(states("publishing", "succeeded")).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
  });

  test("names the stages in order", () => {
    const { stages } = stageProgress(run("preparing", "running"), 2);

    expect(stages.map((stage) => stage.label)).toEqual([
      "準備",
      "実装",
      "検証",
      "PR",
    ]);
  });

  test.each<[string, RunPhase, RunResult, string, string]>([
    ["running", "verifying", "running", "検証", "3/4"],
    ["fixing counts as verifying", "fixing", "running", "検証", "3/4"],
    ["failed", "implementing", "failed", "実装", "2/4"],
    ["succeeded", "publishing", "succeeded", "PR", "4/4"],
  ])(
    "names the stage to show and its position (%s)",
    (_case, phase, result, label, position) => {
      const progress = stageProgress(run(phase, result), 2);

      expect([progress.label, progress.position]).toEqual([label, position]);
    },
  );

  test.each<
    [string, RunPhase, RunResult, number | undefined, string | undefined]
  >([
    ["fixing", "fixing", "running", 2, "直し 1/2"],
    ["fixing with no known limit", "fixing", "running", undefined, "直し 1"],
    ["failed while fixing", "fixing", "failed", 2, "直し 1/2"],
    ["not fixing", "verifying", "running", 2, undefined],
  ])(
    "adds the fixing attempt (%s)",
    (_case, phase, result, fixLimit, expected) => {
      expect(stageProgress(run(phase, result, 1), fixLimit).fixNote).toBe(
        expected,
      );
    },
  );

  test("counts the position among a longer list of stages", () => {
    const progress = stageProgress(run("verifying", "running"), 2, LONG_STAGES);

    expect(progress.position).toBe("5/7");
  });

  test("orders a longer list of stages", () => {
    expect(states("verifying", "running", LONG_STAGES)).toEqual([
      "done",
      "done",
      "done",
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
  });

  test("leaves every stage upcoming when the phase is not in the list", () => {
    const stages = LONG_STAGES.filter((stage) => stage.id !== "verifying");

    expect(states("fixing", "running", stages)).toEqual([
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
  });

  test("names the phase without a position when it is not in the list", () => {
    const stages = LONG_STAGES.filter((stage) => stage.id !== "verifying");

    const progress = stageProgress(run("fixing", "running"), 2, stages);

    expect([progress.label, progress.position]).toEqual(["検証", undefined]);
  });
});

describe("stagesOf", () => {
  test.each(["feature", "bug", "chore"] as const)(
    "gives a %s item the stages of work",
    (kind) => {
      expect(stagesOf(kind).map((stage) => stage.label)).toEqual([
        "準備",
        "実装",
        "検証",
        "PR",
      ]);
    },
  );

  test("gives a setup item the stages of a draft", () => {
    expect(stagesOf("setup").map((stage) => stage.label)).toEqual([
      "準備",
      "案作り",
      "検証",
      "PR",
    ]);
  });

  test("shows the drafting phase of a paused setup run as the paused draft stage", () => {
    expect(
      stageProgress(run("drafting", "paused"), 2, stagesOf("setup")).stages.map(
        (stage) => stage.state,
      ),
    ).toEqual(["done", "paused", "upcoming", "upcoming"]);
  });

  test("names the drafting stage of a paused setup run", () => {
    const progress = stageProgress(
      run("drafting", "paused"),
      2,
      stagesOf("setup"),
    );

    expect([progress.label, progress.position]).toEqual(["案作り", "2/4"]);
  });

  test("moves a setup run on to the verification and the pull request", () => {
    expect(
      stageProgress(
        run("verifying", "running"),
        2,
        stagesOf("setup"),
      ).stages.map((stage) => stage.state),
    ).toEqual(["done", "done", "current", "upcoming"]);
  });
});
