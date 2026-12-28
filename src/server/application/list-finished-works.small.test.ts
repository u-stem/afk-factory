import { describe, expect, test } from "bun:test";

import { createListFinishedWorks } from "@/server/application/list-finished-works";
import type { FinishedWorkSource } from "@/server/application/ports/finished-work-source";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-20T09:00:00.000Z");

const NO_ROUTINE = [{ field: "routine", is: false }] as const;

function item(id: string, status: WorkItemStatus = "done"): WorkItem {
  return {
    id,
    number: 1,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    status,
    source: "ui",
    position: 0,
    productId: "p",
    effectiveProductId: "p",
    repository: null,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    updatedAt: new Date("2026-12-01T09:00:00.000Z"),
  };
}

type Child = {
  readonly id: string;
  readonly status: WorkItemStatus;
  readonly deleted?: boolean;
};

function setUp(
  items: readonly WorkItem[],
  families: Readonly<Record<string, readonly Child[]>> = {},
) {
  const queries: Parameters<FinishedWorkSource["listFinishedWorkIds"]>[0][] =
    [];
  const listFinishedWorks = createListFinishedWorks({
    works: {
      listFinishedWorkIds: (query) => {
        queries.push(query);
        return items.slice(0, query.limit).map(({ id }) => id);
      },
    },
    repository: { findById: (id) => items.find((each) => each.id === id) },
    runs: { listLatest: () => new Map() },
    splits: {
      listChildLinks: (id) =>
        (families[id] ?? []).map((child, index) => ({
          id: child.id,
          number: index + 2,
          title: `Title of ${child.id}`,
          status: child.status,
          order: index + 1,
          dependsOn: [],
          deleted: child.deleted ?? false,
          costUsd: 0,
        })),
    },
    parentOf: (id) =>
      id === "moved"
        ? { id: "parent", number: 9, title: "The parent", status: "done" }
        : null,
    clock: { now: () => NOW },
  });
  return { listFinishedWorks, queries };
}

describe("createListFinishedWorks", () => {
  test("passes on what to list, and asks for one more to know if there are more", () => {
    const { listFinishedWorks, queries } = setUp([item("a"), item("b")]);

    const page = listFinishedWorks({
      limit: 1,
      productId: "p",
      filter: NO_ROUTINE,
    });

    expect([queries, page.works.map(({ id }) => id), page.hasMore]).toEqual([
      [{ limit: 2, productId: "p", filter: NO_ROUTINE, now: NOW }],
      ["a"],
      true,
    ]);
  });

  test("says that nothing follows the last work", () => {
    const { listFinishedWorks } = setUp([item("a")]);

    expect(
      listFinishedWorks({ limit: 1, productId: undefined, filter: [] }).hasMore,
    ).toBe(false);
  });

  test("gives a parent its sub-items in order, without those in the trash", () => {
    const { listFinishedWorks } = setUp([item("parent")], {
      parent: [
        { id: "child-1", status: "done" },
        { id: "child-2", status: "canceled", deleted: true },
        { id: "child-3", status: "canceled" },
      ],
    });

    const [work] = listFinishedWorks({
      limit: 50,
      productId: undefined,
      filter: [],
    }).works;

    expect([
      work?.splitParent,
      work?.children?.map(({ id, status }) => [id, status]),
      work?.childrenProgress,
    ]).toEqual([
      true,
      [
        ["child-1", "done"],
        ["child-3", "canceled"],
      ],
      { done: 1, total: 3, stalled: true, trashed: true },
    ]);
  });

  test("gives an item that was never split no sub-items", () => {
    const { listFinishedWorks } = setUp([item("a")]);

    const [work] = listFinishedWorks({
      limit: 50,
      productId: undefined,
      filter: [],
    }).works;

    expect([work?.splitParent, work?.children, work?.childrenProgress]).toEqual(
      [false, null, null],
    );
  });

  test("names the parent of a sub-item that stands alone", () => {
    const { listFinishedWorks } = setUp([item("moved")]);

    expect(
      listFinishedWorks({ limit: 50, productId: undefined, filter: [] })
        .works[0]?.parent?.title,
    ).toBe("The parent");
  });

  test("leaves out a work whose item is not found", () => {
    const works = createListFinishedWorks({
      works: {
        listFinishedWorkIds: () => ["gone"],
      },
      repository: { findById: () => undefined },
      runs: { listLatest: () => new Map() },
      splits: { listChildLinks: () => [] },
      parentOf: () => null,
      clock: { now: () => NOW },
    });

    expect(
      works({ limit: 50, productId: undefined, filter: [] }).works,
    ).toEqual([]);
  });
});
