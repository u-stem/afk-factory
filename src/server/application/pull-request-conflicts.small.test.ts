import { describe, expect, test } from "bun:test";

import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";

describe("createPullRequestConflicts", () => {
  test("marks nothing at first", () => {
    expect(createPullRequestConflicts().has("run-1")).toBe(false);
  });

  test("marks a run as conflicting", () => {
    const conflicts = createPullRequestConflicts();

    conflicts.set("run-1", true);

    expect(conflicts.has("run-1")).toBe(true);
  });

  test("unmarks a run", () => {
    const conflicts = createPullRequestConflicts();
    conflicts.set("run-1", true);

    conflicts.set("run-1", false);

    expect(conflicts.has("run-1")).toBe(false);
  });

  test("keeps the other runs when it unmarks one", () => {
    const conflicts = createPullRequestConflicts();
    conflicts.set("run-1", true);
    conflicts.set("run-2", true);

    conflicts.set("run-1", false);

    expect(conflicts.has("run-2")).toBe(true);
  });

  test("keeps only the runs that it is told to retain", () => {
    const conflicts = createPullRequestConflicts();
    conflicts.set("run-1", true);
    conflicts.set("run-2", true);

    conflicts.retain(new Set(["run-2"]));

    expect([conflicts.has("run-1"), conflicts.has("run-2")]).toEqual([
      false,
      true,
    ]);
  });
});
