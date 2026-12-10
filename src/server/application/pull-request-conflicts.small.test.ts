import { describe, expect, test } from "bun:test";

import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";

describe("createPullRequestConflicts", () => {
  test("marks nothing at first", () => {
    expect(createPullRequestConflicts().has("item-1")).toBe(false);
  });

  test("marks an item as conflicting", () => {
    const conflicts = createPullRequestConflicts();

    conflicts.set("item-1", true);

    expect(conflicts.has("item-1")).toBe(true);
  });

  test("unmarks an item", () => {
    const conflicts = createPullRequestConflicts();
    conflicts.set("item-1", true);

    conflicts.set("item-1", false);

    expect(conflicts.has("item-1")).toBe(false);
  });

  test("keeps the other items when it unmarks one", () => {
    const conflicts = createPullRequestConflicts();
    conflicts.set("item-1", true);
    conflicts.set("item-2", true);

    conflicts.set("item-1", false);

    expect(conflicts.has("item-2")).toBe(true);
  });

  test("keeps only the items that it is told to retain", () => {
    const conflicts = createPullRequestConflicts();
    conflicts.set("item-1", true);
    conflicts.set("item-2", true);

    conflicts.retain(new Set(["item-2"]));

    expect([conflicts.has("item-1"), conflicts.has("item-2")]).toEqual([
      false,
      true,
    ]);
  });
});
