import { describe, expect, test } from "bun:test";

import {
  currentRedosOf,
  findCurrentDesignOfFlow,
  findLatestDocument,
} from "@/server/application/gate-document-records";
import type { RunDesign } from "@/server/domain/design";
import type { GateRedo } from "@/server/domain/gate-document";
import type { RunRequirements } from "@/server/domain/requirements";

const EARLIER = new Date("2026-12-06T09:00:00.000Z");
const LATER = new Date("2026-12-06T10:00:00.000Z");

function requirementsAt(createdAt: Date): RunRequirements {
  return {
    runId: "run-1",
    summary: "Search the posts by title",
    acceptanceCriteria: ["The list narrows to matching titles"],
    outOfScope: [],
    openQuestions: [],
    digest: "r".repeat(64),
    costUsd: 0,
    activeMs: 0,
    approvedAt: null,
    approvedDigest: null,
    createdAt,
  };
}

function designAt(createdAt: Date): RunDesign {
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
    createdAt,
  };
}

function redoAt(createdAt: Date): GateRedo {
  return { runId: "run-x", previousRunId: "run-1", note: "n", createdAt };
}

function recordsOf(options: {
  readonly requirements?: Date;
  readonly design?: Date;
  readonly requirementsRedos?: readonly Date[];
  readonly designRedos?: readonly Date[];
}) {
  return {
    runRequirements: {
      findLatestOfFlow: () =>
        options.requirements === undefined
          ? undefined
          : requirementsAt(options.requirements),
    },
    runDesigns: {
      findLatestOfFlow: () =>
        options.design === undefined ? undefined : designAt(options.design),
    },
    requirementsRedos: {
      listInFlow: () => (options.requirementsRedos ?? []).map(redoAt),
    },
    designRedos: {
      listInFlow: () => (options.designRedos ?? []).map(redoAt),
    },
  };
}

describe("findLatestDocument", () => {
  test("reads the newest requirements of the flow", () => {
    expect(
      findLatestDocument(
        recordsOf({ requirements: EARLIER }),
        "requirements",
        "run-1",
      )?.createdAt,
    ).toEqual(EARLIER);
  });

  test("reads the newest design of the flow", () => {
    expect(
      findLatestDocument(recordsOf({ design: LATER }), "design", "run-1")
        ?.createdAt,
    ).toEqual(LATER);
  });
});

describe("findCurrentDesignOfFlow", () => {
  test("gives the design written after the newest requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: EARLIER, design: LATER }),
        "run-1",
      ),
    ).toEqual(designAt(LATER));
  });

  test("gives the design written at the same time as the requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: LATER, design: LATER }),
        "run-1",
      ),
    ).toEqual(designAt(LATER));
  });

  test("gives nothing for a design written before the newest requirements", () => {
    expect(
      findCurrentDesignOfFlow(
        recordsOf({ requirements: LATER, design: EARLIER }),
        "run-1",
      ),
    ).toBeUndefined();
  });

  test("gives the design of a flow that has no requirements", () => {
    expect(
      findCurrentDesignOfFlow(recordsOf({ design: EARLIER }), "run-1"),
    ).toEqual(designAt(EARLIER));
  });

  test("gives nothing for a flow without a design", () => {
    expect(
      findCurrentDesignOfFlow(recordsOf({ requirements: EARLIER }), "run-1"),
    ).toBeUndefined();
  });
});

describe("currentRedosOf", () => {
  test("gives all the redos of the requirements, which no document precedes", () => {
    expect(
      currentRedosOf(
        recordsOf({
          requirements: LATER,
          requirementsRedos: [EARLIER, LATER],
        }),
        "requirements_design_first",
        "requirements",
        "run-1",
      ),
    ).toEqual([redoAt(EARLIER), redoAt(LATER)]);
  });

  test("gives only the redos of the design asked since the newest requirements", () => {
    expect(
      currentRedosOf(
        recordsOf({ requirements: LATER, designRedos: [EARLIER, LATER] }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoAt(LATER)]);
  });

  test("counts only the redos of the design since the third version of the requirements", () => {
    const FIRST = new Date("2026-12-06T08:00:00.000Z");
    const SECOND = new Date("2026-12-06T09:00:00.000Z");
    const THIRD = new Date("2026-12-06T10:00:00.000Z");
    const AFTER = new Date("2026-12-06T10:30:00.000Z");

    expect(
      currentRedosOf(
        recordsOf({
          requirements: THIRD,
          requirementsRedos: [SECOND, THIRD],
          designRedos: [FIRST, SECOND, SECOND, AFTER],
        }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoAt(AFTER)]);
  });

  test("gives all the redos of the design in a pattern without requirements", () => {
    expect(
      currentRedosOf(
        recordsOf({ requirements: LATER, designRedos: [EARLIER, LATER] }),
        "design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoAt(EARLIER), redoAt(LATER)]);
  });

  test("gives all the redos of the design when the flow has no requirements yet", () => {
    expect(
      currentRedosOf(
        recordsOf({ designRedos: [EARLIER] }),
        "requirements_design_first",
        "design",
        "run-1",
      ),
    ).toEqual([redoAt(EARLIER)]);
  });
});
