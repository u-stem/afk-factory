import { describe, expect, test } from "bun:test";

import { createListWorkItems } from "@/server/application/list-work-items";

const SUMMARY = {
  id: "id-1",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  status: "todo",
  position: 0,
  effectiveProductId: null,
  createdAt: new Date("2026-12-01T09:00:00.000Z"),
} as const;

describe("createListWorkItems", () => {
  test("returns the summaries from the repository", () => {
    const listWorkItems = createListWorkItems({
      repository: {
        add: () => {},
        list: () => [SUMMARY],
        findById: () => undefined,
        update: () => {},
        markDeleted: () => false,
        restore: () => false,
        purgeDeletedBefore: () => 0,
        move: () => "moved",
        setStatus: () => false,
        listStartCandidates: () => [],
        countByStatus: () => 0,
      },
    });

    const result = listWorkItems();

    expect(result).toEqual([SUMMARY]);
  });
});
