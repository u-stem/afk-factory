import { describe, expect, test } from "bun:test";

import {
  currentRedosOf,
  findCurrentDesignOfFlow,
  findLatestDocument,
} from "@/server/application/gate-document-records";
import type { RunDesign } from "@/server/domain/design";
import type { GateRedo, InFlow } from "@/server/domain/gate-document";
import type { RunRequirements } from "@/server/domain/requirements";

// 記録の時刻。並びには使わないので、実行の回と食い違わせて、時刻を見ていないことを確かめる。
const EARLIER = new Date("2026-12-06T09:00:00.000Z");
const LATER = new Date("2026-12-06T10:00:00.000Z");

function requirementsOf(attempt: number, createdAt = EARLIER) {
  return {
    runId: "run-1",
    summary: "Search the posts by title",
    acceptanceCriteria: ["The list narrows to matching titles"],
    constraints: [],
    outOfScope: [],
    openQuestions: [],
    digest: "r".repeat(64),
    costUsd: 0,
    activeMs: 0,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt,
    attempt,
  } satisfies InFlow<RunRequirements>;
}

function designOf(attempt: number, createdAt = EARLIER) {
  return {
    runId: "run-1",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: [],
    openQuestions: [],
    digest: "d".repeat(64),
    costUsd: 0,
    activeMs: 0,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt,
    attempt,
  } satisfies InFlow<RunDesign>;
}

function redoOf(attempt: number, createdAt = EARLIER) {
  return {
    runId: "run-x",
    previousRunId: "run-1",
    note: "n",
    entry: null,
    createdAt,
    attempt,
  } satisfies InFlow<GateRedo>;
}

// 文書は、書いた実行の回で表す。やり直しは、足した実行の回で表す。
function recordsOf(options: {
  readonly requirements?: InFlow<RunRequirements>;
  readonly design?: InFlow<RunDesign>;
  readonly requirementsRedos?: readonly InFlow<GateRedo>[];
  readonly designRedos?: readonly InFlow<GateRedo>[];
}) {
  return {
    runRequirements: { findLatestOfFlow: () => options.requirements },
    runDesigns: { findLatestOfFlow: () => options.design },
    requirementsRedos: { listInFlow: () => options.requirementsRedos ?? [] },
    designRedos: { listInFlow: () => options.designRedos ?? [] },
  };
}

describe("findLatestDocument", () => {
  test("reads the newest requirements of the flow", () => {
    expect(
      findLatestDocument(
        recordsOf({ requirements: requirementsOf(3) }),
        "requirements",
        "run-1",
      )?.attempt,
    ).toBe(3);
  });

  test("reads the newest design of the flow", () => {
    expect(
      findLatestDocument(recordsOf({ design: designOf(2) }), "design", "run-1")
        ?.attempt,
    ).toBe(2);
  });
});

describe("findCurrentDesignOfFlow", () => {
  test("gives the design written by a run after the one that wrote the newest requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: requirementsOf(1), design: designOf(2) }),
        "run-1",
      ),
    ).toEqual(designOf(2));
  });

  test("gives the design written by the same run as the requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: requirementsOf(2), design: designOf(2) }),
        "run-1",
      ),
    ).toEqual(designOf(2));
  });

  test("gives nothing for a design written by a run before the one that wrote the newest requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: requirementsOf(3), design: designOf(1) }),
        "run-1",
      ),
    ).toBeUndefined();
  });

  test("treats the design of an earlier run as old even when its time is later than the requirements", () => {
    // 設計の記録の時刻が、要件より後でも、設計を書いた実行が前なら、古い設計である。
    expect(
      findCurrentDesignOfFlow(
        recordsOf({
          requirements: requirementsOf(3, EARLIER),
          design: designOf(1, LATER),
        }),
        "run-1",
      ),
    ).toBeUndefined();
  });

  test("keeps the design of a later run even when its time is earlier than the requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({
          requirements: requirementsOf(2, LATER),
          design: designOf(3, EARLIER),
        }),
        "run-1",
      )?.attempt,
    ).toBe(3);
  });

  test("gives the design of a flow that has no requirements", () => {
    expect(
      findCurrentDesignOfFlow(recordsOf({ design: designOf(1) }), "run-1"),
    ).toEqual(designOf(1));
  });

  test("gives nothing for a flow without a design", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: requirementsOf(1) }),
        "run-1",
      ),
    ).toBeUndefined();
  });
});

describe("currentRedosOf", () => {
  test("gives all the redos of the requirements, which no document precedes", () => {
    expect(
      currentRedosOf(
        recordsOf({
          requirements: requirementsOf(3),
          requirementsRedos: [redoOf(2), redoOf(3)],
        }),
        "requirements_design_first",
        "requirements",
        "run-1",
      ),
    ).toEqual([redoOf(2), redoOf(3)]);
  });

  test("gives only the redos of the design added since the run that wrote the newest requirements", () => {
    expect(
      currentRedosOf(
        recordsOf({
          requirements: requirementsOf(3),
          designRedos: [redoOf(2), redoOf(4)],
        }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoOf(4)]);
  });

  test("keeps the redo of the design added by the run that wrote the newest requirements", () => {
    expect(
      currentRedosOf(
        recordsOf({
          requirements: requirementsOf(3),
          designRedos: [redoOf(2), redoOf(3)],
        }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoOf(3)]);
  });

  test("counts only the redos of the design since the third version of the requirements", () => {
    expect(
      currentRedosOf(
        recordsOf({
          requirements: requirementsOf(5),
          requirementsRedos: [redoOf(3), redoOf(5)],
          designRedos: [redoOf(2), redoOf(3), redoOf(4), redoOf(6)],
        }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoOf(6)]);
  });

  test("counts by the runs when the clock stepped back between the redos", () => {
    // 要件の書き直しの後に頼んだ設計のやり直しの時刻が、書き直しより早い。回で数えれば、今の版の分に入る。
    expect(
      currentRedosOf(
        recordsOf({
          requirements: requirementsOf(3, LATER),
          designRedos: [redoOf(2, LATER), redoOf(4, EARLIER)],
        }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoOf(4, EARLIER)]);
  });

  test("gives all the redos of the design in a pattern without requirements", () => {
    expect(
      currentRedosOf(
        recordsOf({
          requirements: requirementsOf(3),
          designRedos: [redoOf(2), redoOf(4)],
        }),
        "design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoOf(2), redoOf(4)]);
  });

  test("gives all the redos of the design when the flow has no requirements yet", () => {
    expect(
      currentRedosOf(
        recordsOf({ designRedos: [redoOf(2)] }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoOf(2)]);
  });
});
