import { describe, expect, test } from "bun:test";

import { taskConditionsOf } from "@/server/application/run-work-item-conditions";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import {
  FLOW_PATTERN_NAMES,
  type FlowPattern,
} from "@/server/domain/flow-pattern";

const NOW = new Date("2026-12-28T09:00:00.000Z");

const { run, item, deps } = fakeContext(NOW);

function conditionsFor(pattern: FlowPattern) {
  return taskConditionsOf({ deps, run: { ...run, pattern }, item });
}

describe("taskConditionsOf", () => {
  test("has conditions only for the patterns that make a pull request", () => {
    expect(
      FLOW_PATTERN_NAMES.filter((pattern) => conditionsFor(pattern) === null),
    ).toEqual(["investigation", "review"]);
  });

  test("counts the summaries in the output of the run", async () => {
    const counted: [string, string][] = [];
    const conditions = taskConditionsOf({
      deps: {
        ...deps,
        workLog: {
          ...deps.workLog,
          countSummaries: async (runId, sessionId) => {
            counted.push([runId, sessionId]);
            return 1;
          },
        },
      },
      run: { ...run, pattern: "implementation" },
      item,
    });

    await conditions?.countSummaries("main-session");

    expect(counted).toEqual([[run.id, "main-session"]]);
  });

  test("gives a child what its parent does not do this time", () => {
    const child = createFakeSplitChild({ run });

    const conditions = taskConditionsOf({
      deps: { ...deps, ...child.deps, ids: { generate: () => "n1" } },
      run: { ...run, pattern: "implementation" },
      item,
    });

    expect(conditions?.text()).toContain(
      "<requirements-out-of-scope-n1>\nSearching the body of the parent\n",
    );
  });
});
