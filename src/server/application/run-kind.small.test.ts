import { describe, expect, test } from "bun:test";

import { readRunKind } from "@/server/application/run-kind";
import { createFakeGateRedos } from "@/server/application/run-work-item-context.test-support";
import type { GateRedo } from "@/server/domain/gate-document";

const NOW = new Date("2026-12-17T09:00:00.000Z");

const REDO: GateRedo = {
  runId: "run-2",
  previousRunId: "run-1",
  note: "n",
  entry: null,
  createdAt: NOW,
};

const NO_REDOS = {
  requirementsRedos: createFakeGateRedos(),
  designRedos: createFakeGateRedos(),
};

describe("readRunKind", () => {
  test("reads a run with no references as a new run", () => {
    expect(
      readRunKind(NO_REDOS, {
        id: "run-2",
        originRunId: null,
        continuesRunId: null,
      }),
    ).toEqual({ kind: "new" });
  });

  test("reads a run that points at the run that created the PR as a revision", () => {
    expect(
      readRunKind(NO_REDOS, {
        id: "run-2",
        originRunId: "run-1",
        continuesRunId: null,
      }),
    ).toEqual({ kind: "revision", originRunId: "run-1" });
  });

  test("reads a run that continues an earlier one, with no redo record, as a continuation", () => {
    expect(
      readRunKind(NO_REDOS, {
        id: "run-2",
        originRunId: null,
        continuesRunId: "run-1",
      }),
    ).toEqual({ kind: "continuation", continuesRunId: "run-1" });
  });

  test("reads a run that a redo of the requirements added as a redo of the requirements", () => {
    expect(
      readRunKind(
        { ...NO_REDOS, requirementsRedos: createFakeGateRedos([REDO]) },
        { id: "run-2", originRunId: null, continuesRunId: "run-1" },
      ),
    ).toEqual({
      kind: "gate_redo",
      continuesRunId: "run-1",
      document: "requirements",
    });
  });

  test("reads a run that a redo of the design added as a redo of the design", () => {
    expect(
      readRunKind(
        { ...NO_REDOS, designRedos: createFakeGateRedos([REDO]) },
        { id: "run-2", originRunId: null, continuesRunId: "run-1" },
      ),
    ).toEqual({
      kind: "gate_redo",
      continuesRunId: "run-1",
      document: "design",
    });
  });

  test("does not query the redo records for a run that the row decides", () => {
    const queried: string[] = [];
    const spy = {
      findByRun: (runId: string) => {
        queried.push(runId);
        return undefined;
      },
      listInFlow: () => [],
      countInFlow: () => 0,
    };
    readRunKind(
      { requirementsRedos: spy, designRedos: spy },
      { id: "run-2", originRunId: null, continuesRunId: null },
    );
    readRunKind(
      { requirementsRedos: spy, designRedos: spy },
      { id: "run-3", originRunId: "run-1", continuesRunId: null },
    );

    expect(queried).toEqual([]);
  });

  test("does not take a redo record of another run for this run", () => {
    expect(
      readRunKind(
        { ...NO_REDOS, designRedos: createFakeGateRedos([REDO]) },
        { id: "run-3", originRunId: null, continuesRunId: "run-1" },
      ),
    ).toEqual({ kind: "continuation", continuesRunId: "run-1" });
  });
});
