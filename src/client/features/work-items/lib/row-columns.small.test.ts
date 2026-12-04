import { describe, expect, test } from "bun:test";

import type {
  WorkItemRunSummary,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  rowDateOf,
  rowLeadOf,
} from "@/client/features/work-items/lib/row-columns";

const CREATED_AT = "2026-12-01T09:00:00.000Z";
const FINISHED_AT = "2026-12-04T09:00:00.000Z";

const RUN: WorkItemRunSummary = {
  phase: "publishing",
  fixCount: 0,
  result: "succeeded",
  failureKind: null,
  startedAt: "2026-12-04T08:00:00.000Z",
  finishedAt: FINISHED_AT,
  prNumber: 3,
  prUrl: "https://github.com/example/repo/pull/3",
};

describe("rowLeadOf", () => {
  test.each(["todo", "running", "in_review", "failed"] as const)(
    "shows the kind of an unfinished item (%s)",
    (status) => {
      expect(rowLeadOf({ kind: "bug", status })).toEqual({
        kind: "kind",
        value: "bug",
      });
    },
  );

  test.each(["done", "canceled"] as const)(
    "shows the result of a finished item (%s)",
    (status) => {
      expect(rowLeadOf({ kind: "bug", status })).toEqual({
        kind: "status",
        value: status,
      });
    },
  );
});

describe("rowDateOf", () => {
  test.each<[WorkItemStatus, WorkItemRunSummary | null]>([
    ["todo", null],
    ["running", RUN],
  ])("gives the creation time of an unfinished item (%s)", (status, run) => {
    expect(rowDateOf({ status, createdAt: CREATED_AT, run })).toBe(CREATED_AT);
  });

  test.each(["done", "canceled"] as const)(
    "gives the finish time of the latest run of a finished item (%s)",
    (status) => {
      expect(rowDateOf({ status, createdAt: CREATED_AT, run: RUN })).toBe(
        FINISHED_AT,
      );
    },
  );

  test.each<[string, WorkItemRunSummary | null]>([
    ["no run", null],
    ["a run without a finish time", { ...RUN, finishedAt: null }],
  ])(
    "gives no date for a finished item without a finish time (%s)",
    (_case, run) => {
      expect(
        rowDateOf({ status: "done", createdAt: CREATED_AT, run }),
      ).toBeNull();
    },
  );
});
