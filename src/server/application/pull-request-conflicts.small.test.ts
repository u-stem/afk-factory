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

  describe("the mark that the resolution waits for the review", () => {
    test("is not there at first", () => {
      const conflicts = createPullRequestConflicts();
      conflicts.set("run-1", true);

      expect(conflicts.awaitsReview("run-1")).toBe(false);
    });

    test("stays when the conflict is marked again", () => {
      const conflicts = createPullRequestConflicts();
      conflicts.set("run-1", true);
      conflicts.setAwaitsReview("run-1", true);

      conflicts.set("run-1", true);

      expect(conflicts.awaitsReview("run-1")).toBe(true);
    });

    test("is removed on its own, and leaves the conflict", () => {
      const conflicts = createPullRequestConflicts();
      conflicts.set("run-1", true);
      conflicts.setAwaitsReview("run-1", true);

      conflicts.setAwaitsReview("run-1", false);

      expect([conflicts.awaitsReview("run-1"), conflicts.has("run-1")]).toEqual(
        [false, true],
      );
    });

    test("goes away with the conflict", () => {
      const conflicts = createPullRequestConflicts();
      conflicts.set("run-1", true);
      conflicts.setAwaitsReview("run-1", true);

      conflicts.set("run-1", false);
      conflicts.set("run-1", true);

      expect(conflicts.awaitsReview("run-1")).toBe(false);
    });

    test("marks no conflict on a run that has none", () => {
      const conflicts = createPullRequestConflicts();

      conflicts.setAwaitsReview("run-1", true);

      expect([conflicts.awaitsReview("run-1"), conflicts.has("run-1")]).toEqual(
        [false, false],
      );
    });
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
