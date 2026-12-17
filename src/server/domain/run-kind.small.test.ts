import { describe, expect, test } from "bun:test";

import { deriveRunKind } from "@/server/domain/run-kind";

describe("deriveRunKind", () => {
  test("decides a run with no references to be a new run", () => {
    expect(
      deriveRunKind({ originRunId: null, continuesRunId: null }, undefined),
    ).toEqual({ kind: "new" });
  });

  test("decides a run that points at the run that created the PR to be a revision", () => {
    expect(
      deriveRunKind({ originRunId: "run-1", continuesRunId: null }, undefined),
    ).toEqual({ kind: "revision", originRunId: "run-1" });
  });

  test("decides a revision of a PR that a continuation made to be a revision, not a continuation", () => {
    expect(
      deriveRunKind(
        { originRunId: "run-2", continuesRunId: "run-1" },
        undefined,
      ),
    ).toEqual({ kind: "revision", originRunId: "run-2" });
  });

  test("decides a run that continues an earlier one, with no redo record, to be a continuation", () => {
    expect(
      deriveRunKind({ originRunId: null, continuesRunId: "run-1" }, undefined),
    ).toEqual({ kind: "continuation", continuesRunId: "run-1" });
  });

  test.each(["requirements", "design"] as const)(
    "decides a run that continues an earlier one, with a redo record of the %s, to be a redo of that document",
    (document) => {
      expect(
        deriveRunKind({ originRunId: null, continuesRunId: "run-1" }, document),
      ).toEqual({ kind: "gate_redo", continuesRunId: "run-1", document });
    },
  );

  test("decides a revision to be a revision even when a redo record exists", () => {
    expect(
      deriveRunKind({ originRunId: "run-1", continuesRunId: null }, "design"),
    ).toEqual({ kind: "revision", originRunId: "run-1" });
  });
});
