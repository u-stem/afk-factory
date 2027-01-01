import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunPhase,
  RunResult,
} from "@/client/features/work-items/api/work-items-api";
import {
  type RunStage,
  runStagesOf,
  runStagesOfRun,
  stageProgress,
  stagesOfParts,
  type StageState,
} from "@/client/features/work-items/lib/run-stages";
import { defaultPatternOf } from "@/shared/flow-pattern";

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

// 通常のパターンの、実装の流れの4つ。
const NORMAL_STAGES = runStagesOf("feature", "implementation");

function run(
  phase: RunPhase,
  result: RunResult,
  fixCount = 0,
  inputRequest: Run["inputRequest"] = null,
) {
  return { phase, result, fixCount, inputRequest };
}

function states(
  phase: RunPhase,
  result: RunResult,
  stages: readonly RunStage[] = NORMAL_STAGES,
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

  test.each(["unanswered", "queued", "continued", "closed"] as const)(
    "marks the stage where a run with a %s stop stopped",
    (state) => {
      const stopped = run("implementing", "failed", 0, {
        id: "s",
        state,
        hasAgentMessage: true,
      });

      expect(
        stageProgress(stopped, 2, NORMAL_STAGES).stages.map(
          (stage) => stage.state,
        ),
      ).toEqual(["done", "stopped", "upcoming", "upcoming"]);
    },
  );

  describe("the implementation stage of a run that stopped at the verification", () => {
    const rejected = (
      phase: RunPhase,
      failureKind: Run["failureKind"],
      result: RunResult = "failed",
    ) =>
      stageProgress(
        { ...run(phase, result), failureKind },
        2,
        NORMAL_STAGES,
      ).stages.map((stage) => stage.state);

    test.each(["verifying", "fixing"] as const)(
      "is ended when the checks did not pass in the %s phase",
      (phase) => {
        expect(rejected(phase, "checks_failed")).toEqual([
          "done",
          "ended",
          "failed",
          "upcoming",
        ]);
      },
    );

    test.each(["missing_trailer", "conflict_unresolved"] as const)(
      "is ended for %s",
      (kind) => {
        expect(rejected("verifying", kind)[1]).toBe("ended");
      },
    );

    test("is ended under the stop mark when the run is a stop", () => {
      const stopped = {
        ...run("fixing", "failed", 2, {
          id: "s",
          state: "unanswered",
          hasAgentMessage: true,
        }),
        failureKind: "checks_failed",
      } as const;

      expect(
        stageProgress(stopped, 2, NORMAL_STAGES).stages.map(
          (stage) => stage.state,
        ),
      ).toEqual(["done", "ended", "stopped", "upcoming"]);
    });

    test("is done when the run failed for another reason", () => {
      expect(rejected("verifying", "budget_exceeded")[1]).toBe("done");
    });

    test("is done when the failure has no kind", () => {
      expect(rejected("verifying", null)[1]).toBe("done");
    });

    test("is done while the run is still verifying", () => {
      expect(rejected("verifying", null, "running")[1]).toBe("done");
    });

    test("is done when the run passed the verification", () => {
      expect(rejected("publishing", "checks_failed")[1]).toBe("done");
    });

    test("is done when the run was paused at the verification", () => {
      expect(rejected("verifying", "checks_failed", "paused")[1]).toBe("done");
    });

    test("leaves the preparation done", () => {
      expect(rejected("verifying", "checks_failed")[0]).toBe("done");
    });
  });

  test("keeps the current stage of a running run that has a stop", () => {
    const running = run("implementing", "running", 0, {
      id: "s",
      state: "unanswered",
      hasAgentMessage: true,
    });

    expect(
      stageProgress(running, 2, NORMAL_STAGES).stages.map(
        (stage) => stage.state,
      ),
    ).toEqual(["done", "current", "upcoming", "upcoming"]);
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

  describe("a design that was redone", () => {
    const DESIGN_STAGES = runStagesOf("feature", "design_first");
    const progress = (
      result: RunResult,
      extra: { pauseReason?: Run["pauseReason"]; designRedone?: boolean },
    ) =>
      stageProgress(
        { ...run("designing", result), ...extra },
        2,
        DESIGN_STAGES,
      ).stages.map((stage) => stage.state);

    test("marks the design as done in the run that ended for a redo, not as canceled", () => {
      expect(progress("canceled", { designRedone: true })).toEqual([
        "done",
        "done",
        "upcoming",
        "upcoming",
        "upcoming",
      ]);
    });

    test("keeps the mark of a cancel for a canceled run that did not end for a redo", () => {
      expect(progress("canceled", { designRedone: false })[1]).toBe("canceled");
    });

    test("leaves the design as upcoming in a run that waits to start after a redo, not as paused", () => {
      expect(progress("paused", { pauseReason: "design_redo" })).toEqual([
        "done",
        "upcoming",
        "upcoming",
        "upcoming",
        "upcoming",
      ]);
    });

    test("leaves the design as upcoming while a revision of the mockup waits to start", () => {
      expect(progress("paused", { pauseReason: "mockup_redo" })[1]).toBe(
        "upcoming",
      );
    });

    test("marks the design that waits to be confirmed as such, not as paused", () => {
      expect(progress("paused", { pauseReason: "design_review" })[1]).toBe(
        "confirming",
      );
    });

    test("marks a run that is not on a design stage of the pattern as upcoming everywhere when it waits to start", () => {
      expect(
        stageProgress(
          { ...run("designing", "paused"), pauseReason: "design_redo" },
          2,
          NORMAL_STAGES,
        ).stages.map((stage) => stage.state),
      ).toEqual(["upcoming", "upcoming", "upcoming", "upcoming"]);
    });
  });

  test("treats every stage of a succeeded run as done", () => {
    expect(states("publishing", "succeeded")).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
  });

  test("drops the stages after the last one that a succeeded run reached", () => {
    expect(states("verifying", "succeeded")).toEqual(["done", "done", "done"]);
  });

  test("ends a succeeded run at the implementing stage without the verifying and pull request stages", () => {
    expect(states("implementing", "succeeded")).toEqual(["done", "done"]);
  });

  test("keeps the stages after the pull request stage for a run that reached it", () => {
    expect(states("publishing", "succeeded", LONG_STAGES)).toEqual([
      "done",
      "done",
      "done",
      "done",
      "done",
      "done",
      "upcoming",
    ]);
  });

  test("keeps every stage of a run that stopped before the pull request stage", () => {
    expect(states("verifying", "failed")).toHaveLength(4);
  });

  test("treats every stage as done when a succeeded run is at a stage that is not in the list", () => {
    const { stages } = stageProgress(run("fixing", "succeeded"), 2, [
      { id: "preparing", label: "A" },
      { id: "publishing", label: "B" },
    ]);

    expect(stages.map((stage) => stage.state)).toEqual(["done", "done"]);
  });

  test("names the stages in order", () => {
    const { stages } = stageProgress(
      run("preparing", "running"),
      2,
      NORMAL_STAGES,
    );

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
    ["succeeded without publishing", "verifying", "succeeded", "検証", "3/3"],
    ["succeeded at implementing", "implementing", "succeeded", "実装", "2/2"],
  ])(
    "names the stage to show and its position (%s)",
    (_case, phase, result, label, position) => {
      const progress = stageProgress(run(phase, result), 2, NORMAL_STAGES);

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
      expect(
        stageProgress(run(phase, result, 1), fixLimit, NORMAL_STAGES).fixNote,
      ).toBe(expected);
    },
  );

  test("adds no count to the fixing attempt before a counted fix", () => {
    expect(
      stageProgress(run("fixing", "running", 0), 2, NORMAL_STAGES).fixNote,
    ).toBe("直し");
  });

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

describe("stagesOfParts", () => {
  test("merges the parts that start in the same phase into one stage", () => {
    expect(
      stagesOfParts("feature", ["implement", "implement"]).map(
        (stage) => stage.id,
      ),
    ).toEqual(["implementing"]);
  });

  test("keeps the also-at phase of a later part that merges into a stage", () => {
    expect(stagesOfParts("review", ["implement", "review"])).toEqual([
      { id: "implementing", label: "レビュー", alsoAt: "verifying" },
    ]);
  });

  test("keeps the also-at phase of the first part when a later part merges", () => {
    expect(stagesOfParts("review", ["review", "implement"])).toEqual([
      { id: "implementing", label: "レビュー", alsoAt: "verifying" },
    ]);
  });

  test("keeps the first also-at phase when both parts have one", () => {
    expect(stagesOfParts("review", ["review", "review"])).toEqual([
      { id: "implementing", label: "レビュー", alsoAt: "verifying" },
    ]);
  });
});

describe("runStagesOf", () => {
  const IMPLEMENTATION_STAGES = [
    { id: "preparing", label: "準備" },
    { id: "implementing", label: "実装" },
    { id: "verifying", label: "検証" },
    { id: "publishing", label: "PR" },
  ];

  test.each(["feature", "bug", "chore", "setup"] as const)(
    "gives the kind %s the stages of an implementation",
    (kind) => {
      expect(runStagesOf(kind, defaultPatternOf(kind))).toEqual(
        IMPLEMENTATION_STAGES,
      );
    },
  );

  test("gives an implementation that starts with a design a stage for the design after the preparing", () => {
    expect(runStagesOf("feature", "design_first")).toEqual([
      { id: "preparing", label: "準備" },
      { id: "designing", label: "設計" },
      { id: "implementing", label: "実装" },
      { id: "verifying", label: "検証" },
      { id: "publishing", label: "PR" },
    ]);
  });

  test("gives an implementation that starts with both documents the requirements and then the design after the preparing", () => {
    expect(runStagesOf("feature", "requirements_design_first")).toEqual([
      { id: "preparing", label: "準備" },
      { id: "defining_requirements", label: "要件" },
      { id: "designing", label: "設計" },
      { id: "implementing", label: "実装" },
      { id: "verifying", label: "検証" },
      { id: "publishing", label: "PR" },
    ]);
  });

  test("gives the same stages for the same kind and pattern", () => {
    expect(runStagesOf("bug", "design_first")).toBe(
      runStagesOf("bug", "design_first"),
    );
  });

  test("gives another stages for another pattern of the same kind", () => {
    expect(runStagesOf("bug", "design_first")).not.toBe(
      runStagesOf("bug", "implementation"),
    );
  });

  test("shows the position among the five stages of a design first run", () => {
    const progress = stageProgress(
      run("designing", "running"),
      2,
      runStagesOf("feature", "design_first"),
    );

    expect([progress.label, progress.position]).toEqual(["設計", "2/5"]);
  });

  test("marks the design done and the implementation current", () => {
    const progress = stageProgress(
      run("implementing", "running"),
      2,
      runStagesOf("feature", "design_first"),
    );

    expect(progress.stages.map((stage) => stage.state)).toEqual([
      "done",
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
  });

  test("marks the design failed when the run fails while it designs", () => {
    const progress = stageProgress(
      run("designing", "failed"),
      2,
      runStagesOf("feature", "design_first"),
    );

    expect(progress.stages.map((stage) => stage.state)).toEqual([
      "done",
      "failed",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
  });

  test("gives an investigation its ids and labels", () => {
    expect(
      runStagesOf("investigation", defaultPatternOf("investigation")),
    ).toEqual([
      { id: "preparing", label: "準備" },
      { id: "implementing", label: "調査" },
      { id: "reporting", label: "報告" },
    ]);
  });

  test("gives a review its ids and labels, counting verifying as the review", () => {
    expect(runStagesOf("review", defaultPatternOf("review"))).toEqual([
      { id: "preparing", label: "準備" },
      { id: "implementing", label: "レビュー", alsoAt: "verifying" },
      { id: "reporting", label: "報告" },
    ]);
  });

  test("names the stages of an investigation prepare, investigate and report", () => {
    expect(
      runStagesOf("investigation", defaultPatternOf("investigation")).map(
        (stage) => stage.label,
      ),
    ).toEqual(["準備", "調査", "報告"]);
  });

  test("names the stages of a review prepare, review and report", () => {
    expect(
      runStagesOf("review", defaultPatternOf("review")).map(
        (stage) => stage.label,
      ),
    ).toEqual(["準備", "レビュー", "報告"]);
  });

  test("counts the verifying phase of a review as the review stage", () => {
    const progress = stageProgress(
      run("verifying", "running"),
      2,
      runStagesOf("review", defaultPatternOf("review")),
    );

    expect([progress.label, progress.position]).toEqual(["レビュー", "2/3"]);
  });

  test("names the stages of the other kinds prepare, implement, verify and pull request", () => {
    expect(
      runStagesOf("feature", defaultPatternOf("feature")).map(
        (stage) => stage.label,
      ),
    ).toEqual(["準備", "実装", "検証", "PR"]);
  });

  test("ends the stages of a succeeded investigation at the report", () => {
    const progress = stageProgress(
      run("reporting", "succeeded"),
      2,
      runStagesOf("investigation", defaultPatternOf("investigation")),
    );

    expect(progress.stages.map((stage) => stage.state)).toEqual([
      "done",
      "done",
      "done",
    ]);
  });

  test("shows the position among the three stages of an investigation", () => {
    const progress = stageProgress(
      run("implementing", "running"),
      2,
      runStagesOf("investigation", defaultPatternOf("investigation")),
    );

    expect([progress.label, progress.position]).toEqual(["調査", "2/3"]);
  });

  test("marks the stage where a failed investigation stopped", () => {
    const progress = stageProgress(
      run("reporting", "failed"),
      2,
      runStagesOf("investigation", defaultPatternOf("investigation")),
    );

    expect(progress.stages.map((stage) => stage.state)).toEqual([
      "done",
      "done",
      "failed",
    ]);
  });
});

describe("runStagesOfRun", () => {
  // タスクが、今は通常に選び直されていても、設計から始めた回は、設計の段階を持つ。
  test("keeps the stage of the design for a run that started with a design", () => {
    const stages = runStagesOfRun("feature", { pattern: "design_first" });

    expect(
      stageProgress(run("designing", "failed"), 2, stages).stages.map(
        (stage) => stage.state,
      ),
    ).toEqual(["done", "failed", "upcoming", "upcoming", "upcoming"]);
  });

  // タスクが、今は設計から始めるに選び直されていても、通常で始めた回は、設計の段階を持たない。
  test("gives a run that started with the default pattern no stage for the design", () => {
    const stages = runStagesOfRun("feature", { pattern: "implementation" });

    expect(stages.map((stage) => stage.id)).toEqual([
      "preparing",
      "implementing",
      "verifying",
      "publishing",
    ]);
  });

  test("gives a run with no record the stages of the default pattern of the kind", () => {
    const stages = runStagesOfRun("investigation", { pattern: null });

    expect(stages).toBe(runStagesOf("investigation", "investigation"));
  });
});
