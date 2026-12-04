import { describe, expect, test } from "bun:test";

import {
  rowDateOf,
  rowLeadOf,
} from "@/client/features/work-items/lib/row-columns";

const CREATED_AT = "2026-12-01T09:00:00.000Z";
const FINISHED_AT = "2026-12-04T09:00:00.000Z";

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
  test.each(["todo", "running", "in_review", "failed"] as const)(
    "gives the creation time of an unfinished item (%s)",
    (status) => {
      expect(
        rowDateOf({ status, createdAt: CREATED_AT, finishedAt: null }),
      ).toBe(CREATED_AT);
    },
  );

  test.each(["done", "canceled"] as const)(
    "gives the finish time of a finished item (%s)",
    (status) => {
      expect(
        rowDateOf({ status, createdAt: CREATED_AT, finishedAt: FINISHED_AT }),
      ).toBe(FINISHED_AT);
    },
  );

  test("gives no date for a finished item without a finish time", () => {
    expect(
      rowDateOf({ status: "done", createdAt: CREATED_AT, finishedAt: null }),
    ).toBeNull();
  });
});
