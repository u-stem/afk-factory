import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewWorkItem, WorkItemKind } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteImprovementProposalStore } from "@/server/infrastructure/db/sqlite-improvement-proposal-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T09:00:00.000Z");
const SINCE = new Date("2026-12-04T00:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function newItem(
  id: string,
  overrides: Partial<NewWorkItem> = {},
): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "chore",
    description: "",
    productId: null,
    repository: null,
    source: "improvement",
    status: "on_hold",
    causedBy: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

const PROPOSAL = {
  repository: "acme/web",
  failureKind: "checks_failed",
  failedCheck: "lint",
} as const;

function addProposal(id: string, overrides: Partial<NewWorkItem> = {}) {
  createSqliteImprovementProposalStore(db).add({
    item: newItem(id, overrides),
    proposal: PROPOSAL,
  });
}

// 作業項目を、確認待ちで足して、PR のマージで完了にする。
function addMerged(id: string, at: Date, overrides: Partial<NewWorkItem> = {}) {
  const repository = createSqliteWorkItemRepository(db);
  repository.add(
    newItem(id, {
      source: "ui",
      kind: "feature",
      status: "in_review",
      ...overrides,
    }),
  );
  repository.finish(id, "in_review", "done", {
    at,
    actor: "factory",
    reason: "pr_merged",
    runId: null,
  });
}

describe("createSqliteImprovementProposalStore", () => {
  describe("add", () => {
    test("writes the item as held with the source of an improvement", () => {
      addProposal("item-a");

      expect(
        db.values(sql`SELECT source, status, kind FROM work_items`),
      ).toEqual([["improvement", "on_hold", "chore"]]);
    });

    test("writes the failure that the item came from", () => {
      addProposal("item-a");

      expect(
        db.values(
          sql`SELECT work_item_id, repository, failure_kind, failed_check, created_at FROM improvement_proposals`,
        ),
      ).toEqual([
        ["item-a", "acme/web", "checks_failed", "lint", CREATED_AT.getTime()],
      ]);
    });

    test("writes a failure without a check as null", () => {
      createSqliteImprovementProposalStore(db).add({
        item: newItem("item-a"),
        proposal: {
          repository: "acme/web",
          failureKind: "setup_failed",
          failedCheck: null,
        },
      });

      expect(
        db.values(sql`SELECT failed_check FROM improvement_proposals`),
      ).toEqual([[null]]);
    });

    test("fails when the record cannot be written", () => {
      db.run(sql`DROP TABLE improvement_proposals`);

      expect(() => addProposal("item-a")).toThrow();
    });

    test("leaves no item behind when the record cannot be written", () => {
      db.run(sql`DROP TABLE improvement_proposals`);
      try {
        addProposal("item-a");
      } catch {
        // 書けなかったことは、上のテストが確かめる。ここでは、項目が残らないことだけを見る。
      }

      expect(db.values(sql`SELECT id FROM work_items`)).toEqual([]);
    });
  });

  describe("list", () => {
    test("lists nothing when no proposal was made", () => {
      expect(createSqliteImprovementProposalStore(db).list()).toEqual([]);
    });

    test("reads a proposal with the present state of its item", () => {
      addProposal("item-a");

      expect(createSqliteImprovementProposalStore(db).list()).toEqual([
        {
          repository: "acme/web",
          failureKind: "checks_failed",
          failedCheck: "lint",
          createdAt: CREATED_AT,
          workItem: { status: "on_hold", finishedAt: null, deletedAt: null },
        },
      ]);
    });

    test("reads the time a proposal finished", () => {
      addProposal("item-a", { status: "todo" });
      createSqliteWorkItemRepository(db).finish("item-a", "todo", "canceled", {
        at: MERGED_AT,
        actor: "human",
        reason: "cancel",
        runId: null,
      });

      expect(
        createSqliteImprovementProposalStore(db).list()[0]?.workItem,
      ).toEqual({ status: "canceled", finishedAt: MERGED_AT, deletedAt: null });
    });

    test("reads a proposal whose item is marked as deleted", () => {
      addProposal("item-a");
      createSqliteWorkItemRepository(db).markDeleted("item-a", MERGED_AT);

      expect(
        createSqliteImprovementProposalStore(db).list()[0]?.workItem.deletedAt,
      ).toEqual(MERGED_AT);
    });

    test("lists the proposals from the oldest", () => {
      addProposal("item-b", { createdAt: MERGED_AT });
      addProposal("item-a");

      expect(
        createSqliteImprovementProposalStore(db)
          .list()
          .map((record) => record.createdAt),
      ).toEqual([CREATED_AT, MERGED_AT]);
    });

    test("refuses an unknown failure kind", () => {
      addProposal("item-a");
      db.run(sql`UPDATE improvement_proposals SET failure_kind = 'nope'`);

      expect(() => createSqliteImprovementProposalStore(db).list()).toThrow(
        "Invalid improvement proposal row item-a: failureKind invalid_value",
      );
    });

    test("refuses an unknown status of the item", () => {
      addProposal("item-a");
      db.run(sql`UPDATE work_items SET status = 'nope'`);

      expect(() => createSqliteImprovementProposalStore(db).list()).toThrow(
        "Invalid improvement proposal row item-a: status invalid_value",
      );
    });
  });

  describe("countUnfinished", () => {
    const count = () =>
      createSqliteImprovementProposalStore(db).countUnfinished();

    test("is zero when no proposal was made", () => {
      expect(count()).toBe(0);
    });

    test("counts a proposal on hold", () => {
      addProposal("item-a");

      expect(count()).toBe(1);
    });

    test("leaves out a proposal that finished", () => {
      addProposal("item-a", { status: "todo" });
      createSqliteWorkItemRepository(db).finish("item-a", "todo", "canceled", {
        at: MERGED_AT,
        actor: "human",
        reason: "cancel",
        runId: null,
      });

      expect(count()).toBe(0);
    });

    test("leaves out a proposal that is marked as deleted", () => {
      addProposal("item-a");
      createSqliteWorkItemRepository(db).markDeleted("item-a", MERGED_AT);

      expect(count()).toBe(0);
    });

    test("leaves out an item of the same source without a failure", () => {
      createSqliteWorkItemRepository(db).add(newItem("item-a"));

      expect(count()).toBe(0);
    });
  });

  describe("countMergedSince", () => {
    const count = (since: Date = SINCE) =>
      createSqliteImprovementProposalStore(db).countMergedSince(since);

    test("is zero when nothing was merged", () => {
      expect(count()).toBe(0);
    });

    test("counts the items that were merged", () => {
      addMerged("item-a", MERGED_AT);
      addMerged("item-b", MERGED_AT);

      expect(count()).toBe(2);
    });

    test("counts an item that was merged at the start of the span", () => {
      addMerged("item-a", SINCE);

      expect(count()).toBe(1);
    });

    test("leaves out an item that was merged before the span", () => {
      addMerged("item-a", new Date(SINCE.getTime() - 1));

      expect(count()).toBe(0);
    });

    test("leaves out an item of the improvement source", () => {
      addMerged("item-a", MERGED_AT, { source: "improvement" });

      expect(count()).toBe(0);
    });

    test("counts the items of the other sources", () => {
      addMerged("item-a", MERGED_AT, { source: "github_issue" });

      expect(count()).toBe(1);
    });

    test.each(["setup", "investigation"] as const satisfies WorkItemKind[])(
      "leaves out an item of the kind %s",
      (kind) => {
        addMerged("item-a", MERGED_AT, { kind });

        expect(count()).toBe(0);
      },
    );

    test("counts an item that is marked as deleted", () => {
      addMerged("item-a", MERGED_AT);
      createSqliteWorkItemRepository(db).markDeleted("item-a", MERGED_AT);

      expect(count()).toBe(1);
    });

    test("leaves out an item that finished for another reason", () => {
      const repository = createSqliteWorkItemRepository(db);
      repository.add(
        newItem("item-a", {
          source: "ui",
          kind: "feature",
          status: "in_review",
        }),
      );
      repository.finish("item-a", "in_review", "canceled", {
        at: MERGED_AT,
        actor: "factory",
        reason: "pr_closed",
        runId: null,
      });

      expect(count()).toBe(0);
    });

    test("counts an item once when the merge was recorded twice", () => {
      addMerged("item-a", MERGED_AT);
      db.run(
        sql`INSERT INTO work_item_status_changes (work_item_id, from_status, to_status, changed_at, run_id, reason, actor) VALUES ('item-a', 'in_review', 'done', ${MERGED_AT.getTime()}, NULL, 'pr_merged', 'factory')`,
      );

      expect(count()).toBe(1);
    });
  });
});
