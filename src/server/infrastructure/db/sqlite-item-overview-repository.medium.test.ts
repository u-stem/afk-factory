import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { Overview } from "@/server/domain/overview";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  workItemOverviews,
  workItems,
} from "@/server/infrastructure/db/schema";
import { createSqliteItemOverviewRepository } from "@/server/infrastructure/db/sqlite-item-overview-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-31T00:00:00.000Z");
const ITEM = {
  id: "item-1",
  title: "The title of item-1",
  description: "People cannot find it.",
};

const overviewOf = (before: string): Overview => ({
  before,
  after: "They find it.",
  blocks: [
    {
      kind: "tags",
      title: "Not covered",
      items: [{ text: "Login", tone: "plain" }],
    },
  ],
});

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  add(ITEM.id, ITEM.description);
});

afterEach(() => {
  db.$client.close();
});

function add(id: string, description: string) {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `The title of ${id}`,
    kind: "feature",
    description,
    productId: null,
    repository: null,
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
  });
}

const change = (values: Partial<typeof workItems.$inferInsert>) =>
  db.update(workItems).set(values).where(eq(workItems.id, ITEM.id)).run();

const overviews = () => createSqliteItemOverviewRepository(db);

describe("createSqliteItemOverviewRepository", () => {
  test("gives back an overview of the current description", () => {
    overviews().record(ITEM, overviewOf("Now"), NOW);

    expect(overviews().find(ITEM)).toEqual(overviewOf("Now"));
  });

  test("has nothing for an item without an overview", () => {
    expect(overviews().find(ITEM)).toBeNull();
  });

  test.each([{ description: "Something else" }, { title: "Something else" }])(
    "has nothing after a text was changed to %j",
    (changed) => {
      overviews().record(ITEM, overviewOf("Now"), NOW);

      expect(overviews().find({ ...ITEM, ...changed })).toBeNull();
    },
  );

  test("replaces the overview of an earlier description", () => {
    overviews().record(ITEM, overviewOf("Earlier"), NOW);
    change({ description: "Rewritten" });
    const rewritten = { ...ITEM, description: "Rewritten" };

    overviews().record(rewritten, overviewOf("Later"), NOW);

    expect(overviews().find(rewritten)).toEqual(overviewOf("Later"));
  });

  test.each([{ description: "Rewritten" }, { title: "Rewritten" }])(
    "writes nothing when a text was changed to %j while it was drawn",
    (changed) => {
      change(changed);

      overviews().record(ITEM, overviewOf("Now"), NOW);

      expect(db.select().from(workItemOverviews).all()).toEqual([]);
    },
  );

  test("writes nothing for an item that is gone", () => {
    overviews().record({ ...ITEM, id: "gone" }, overviewOf("Now"), NOW);

    expect(db.select().from(workItemOverviews).all()).toEqual([]);
  });

  test("lists the items whose current description has no overview, in their order", () => {
    add("item-2", "Another");
    add("item-3", "Drawn");
    overviews().record(
      {
        id: "item-3",
        title: "The title of item-3",
        description: "Drawn",
      },
      overviewOf("Now"),
      NOW,
    );

    expect(overviews().listUndrawn()).toEqual([
      {
        id: "item-1",
        kind: "feature",
        source: "ui",
        title: "The title of item-1",
        description: ITEM.description,
      },
      {
        id: "item-2",
        kind: "feature",
        source: "ui",
        title: "The title of item-2",
        description: "Another",
      },
    ]);
  });

  test("lists an item again after its description was changed", () => {
    overviews().record(ITEM, overviewOf("Now"), NOW);
    change({ description: "Rewritten" });

    expect(overviews().listUndrawn()).toMatchObject([
      { description: "Rewritten" },
    ]);
  });

  test("lists an item whose overview can no longer be read", () => {
    overviews().record(ITEM, overviewOf("Now"), NOW);
    db.update(workItemOverviews).set({ overview: "{}" }).run();

    expect(overviews().listUndrawn()).toMatchObject([{ id: ITEM.id }]);
  });

  test.each<[string, Partial<typeof workItems.$inferInsert>]>([
    ["finished", { status: "done", finishedAt: NOW }],
    ["deleted", { deletedAt: NOW }],
  ])("does not list an item that is %s", (_name, values) => {
    change(values);

    expect(overviews().listUndrawn()).toEqual([]);
  });

  test("tells which item has a kind that it does not know", () => {
    change({ kind: "unknown" });

    expect(() => overviews().listUndrawn()).toThrow(
      "The work item item-1 has an unknown kind or source",
    );
  });

  test("goes away with the item", () => {
    overviews().record(ITEM, overviewOf("Now"), NOW);
    change({ deletedAt: NOW });

    createSqliteWorkItemRepository(db).purgeDeletedBefore(
      NOW.getTime(),
      NOW.getTime(),
    );

    expect(db.select().from(workItemOverviews).all()).toEqual([]);
  });
});
