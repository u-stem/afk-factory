import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  products,
  repositories,
  runs,
  scheduledCheckResults,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteAwayHistory } from "@/server/infrastructure/db/sqlite-away-history";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const T0 = new Date("2026-12-20T00:00:00.000Z");

function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

let db: AppDatabase;
let clockMinutes = 0;
let unreadable: string[] = [];

beforeEach(() => {
  db = openTestDatabase();
  clockMinutes = 0;
  unreadable = [];
  createSqliteWorkItemRepository(db).add({
    id: "item-a",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: T0,
    updatedAt: T0,
  });
});

afterEach(() => {
  db.$client.close();
});

function history() {
  return createSqliteAwayHistory(db, {
    onUnreadable: (message) => unreadable.push(message),
  });
}

function settings() {
  return createSqliteFactorySettingsRepository(db, {
    clock: { now: () => at(clockMinutes) },
  });
}

function addChange(
  fromStatus: string,
  toStatus: string,
  minutes: number,
  reason = "start",
) {
  db.insert(workItemStatusChanges)
    .values({
      workItemId: "item-a",
      fromStatus,
      toStatus,
      changedAt: at(minutes),
      runId: null,
      reason,
      actor: "factory",
    })
    .run();
}

function addRun(id: string, startedAt: Date, costUsd: number) {
  db.insert(runs)
    .values({
      id,
      workItemId: "item-a",
      attempt: 1,
      repository: "acme/web",
      branch: `afk/${id}`,
      phase: "implementing",
      fixCount: 0,
      result: "succeeded",
      startedAt,
      activeMs: 0,
      costUsd,
    })
    .run();
}

describe("statusChanges", () => {
  test("returns 0 as the last id when there is no history", () => {
    expect(history().maxStatusChangeId()).toBe(0);
  });

  test("returns the rows after the first id up to the last id", () => {
    addChange("todo", "running", 1);
    addChange("running", "failed", 2);
    addChange("failed", "todo", 3);
    addChange("todo", "running", 4);

    expect(
      history()
        .statusChanges(1, 3)
        .map((row) => row.id),
    ).toEqual([2, 3]);
  });

  test("reads the statuses, the time and the reason of a row", () => {
    addChange("running", "paused", 5, "usage_limit");

    expect(history().statusChanges(0, 1)).toEqual([
      {
        id: 1,
        workItemId: "item-a",
        from: "running",
        to: "paused",
        changedAt: at(5),
        reason: "usage_limit",
      },
    ]);
  });

  test("skips a row with a status outside the list and says so", () => {
    addChange("todo", "nowhere", 1);
    addChange("running", "done", 2);

    expect([
      history()
        .statusChanges(0, 2)
        .map((row) => row.id),
      unreadable,
    ]).toEqual([[2], ["Skipped status change row 1: toStatus invalid_value"]]);
  });

  test("skips a row with a first status outside the list and says so", () => {
    addChange("nowhere", "running", 1);

    expect([history().statusChanges(0, 1), unreadable]).toEqual([
      [],
      ["Skipped status change row 1: fromStatus invalid_value"],
    ]);
  });
});

describe("liveStatuses and liveItems", () => {
  function addItem(id: string, number: number) {
    createSqliteWorkItemRepository(db).add({
      id,
      source: "ui",
      title: `Title ${id}`,
      kind: "investigation",
      description: "",
      productId: null,
      repository: null,
      status: "running",
      createdAt: T0,
      updatedAt: T0,
    });
    db.update(workItems).set({ number }).where(eq(workItems.id, id)).run();
  }

  test("returns the statuses of the items that are alive", () => {
    addItem("item-b", 2);

    expect([...history().liveStatuses(["item-a", "item-b", "item-x"])]).toEqual(
      [
        ["item-a", "todo"],
        ["item-b", "running"],
      ],
    );
  });

  test("leaves out an item that was deleted", () => {
    db.update(workItems)
      .set({ deletedAt: T0 })
      .where(eq(workItems.id, "item-a"))
      .run();

    expect([...history().liveStatuses(["item-a"])]).toEqual([]);
  });

  test("reads more ids than one query takes", () => {
    const ids = Array.from({ length: 1200 }, (_, index) => `missing-${index}`);

    expect([...history().liveStatuses([...ids, "item-a"])]).toEqual([
      ["item-a", "todo"],
    ]);
  });

  test("returns the values of a row for the summary", () => {
    addItem("item-b", 7);

    expect(history().liveItems(["item-b"]).get("item-b")).toEqual({
      id: "item-b",
      number: 7,
      title: "Title item-b",
      kind: "investigation",
      status: "running",
      productId: null,
    });
  });

  test("returns nothing for no ids", () => {
    expect([...history().liveItems([])]).toEqual([]);
  });

  test("skips a row with a status outside the list in both reads", () => {
    db.update(workItems)
      .set({ status: "nowhere" })
      .where(eq(workItems.id, "item-a"))
      .run();

    expect([
      [...history().liveStatuses(["item-a"])],
      [...history().liveItems(["item-a"])],
      unreadable,
    ]).toEqual([
      [],
      [],
      [
        "Skipped work item row item-a: status invalid_value",
        "Skipped work item row item-a: status invalid_value",
      ],
    ]);
  });

  test("skips a row with a kind outside the list", () => {
    db.update(workItems)
      .set({ kind: "nowhere" })
      .where(eq(workItems.id, "item-a"))
      .run();

    expect([[...history().liveItems(["item-a"])], unreadable]).toEqual([
      [],
      ["Skipped work item row item-a: kind invalid_value"],
    ]);
  });
});

describe("runCosts", () => {
  test("returns the runs that started since the time", () => {
    addRun("run-old", at(-60), 1);
    addRun("run-new", at(10), 2);

    expect([...history().runCosts(at(0), [])]).toEqual([["run-new", 2]]);
  });

  test("returns the runs that were asked for even if they started before", () => {
    addRun("run-old", at(-60), 1);

    expect([...history().runCosts(at(0), ["run-old"])]).toEqual([
      ["run-old", 1],
    ]);
  });
});

describe("the history of the auto-run", () => {
  test("has no latest row before the auto-run changes", () => {
    expect(history().latestAutoRunChangeId()).toBeNull();
  });

  test("returns the latest row of the auto-run", () => {
    settings().update({ autoRun: true }, "api");
    settings().update({ keepAwake: false }, "api");
    settings().update({ autoRun: false }, "api");

    expect(history().latestAutoRunChangeId()).toBe(3);
  });

  test("returns the times the auto-run was turned off", () => {
    clockMinutes = 10;
    settings().update({ autoRun: true }, "api");
    clockMinutes = 20;
    settings().update({ autoRun: false }, "api");
    clockMinutes = 30;
    settings().update({ autoRun: true }, "api");

    expect(history().autoRunOffAt(at(0), at(60))).toEqual([at(20).getTime()]);
  });

  test("leaves out a change outside the period", () => {
    clockMinutes = 10;
    settings().update({ autoRun: true }, "api");
    clockMinutes = 20;
    settings().update({ autoRun: false }, "api");

    expect(history().autoRunOffAt(at(25), at(60))).toEqual([]);
  });
});

describe("openProposalCount", () => {
  function addProposal(treatment: string, minutes: number) {
    db.insert(auditProposals)
      .values({
        title: `Proposal ${minutes} ${treatment}`,
        stage: "design",
        treatment,
        createdAt: at(minutes),
      })
      .run();
  }

  test("counts the open proposals made in the period", () => {
    addProposal("open", 5);
    addProposal("open", 50);
    addProposal("accepted", 6);
    addProposal("open", 500);

    expect(history().openProposalCount(at(0), at(60))).toBe(2);
  });

  test("counts 0 when there is none", () => {
    expect(history().openProposalCount(at(0), at(60))).toBe(0);
  });
});

describe("defectItemCount", () => {
  test("counts the tasks made in the period from the defects of the audits", () => {
    for (const [id, source, minutes, deletedAt] of [
      ["early", "audit_defect", 5, null],
      ["late", "audit_defect", 50, null],
      ["after", "audit_defect", 500, null],
      ["deleted", "audit_defect", 7, at(8)],
      ["by-hand", "ui", 6, null],
    ] as const) {
      createSqliteWorkItemRepository(db).add({
        id,
        source,
        title: "Title",
        kind: "bug",
        description: "",
        productId: null,
        repository: null,
        status: "todo",
        createdAt: at(minutes),
        updatedAt: at(minutes),
      });
      db.update(workItems).set({ deletedAt }).where(eq(workItems.id, id)).run();
    }

    expect(history().defectItemCount(at(0), at(60))).toBe(2);
  });
});

describe("scheduledCheckOutcomes", () => {
  function addResults(results: readonly (readonly [string, number])[]) {
    db.insert(products)
      .values({ id: "p1", name: "Store", createdAt: T0, updatedAt: T0 })
      .run();
    db.insert(repositories)
      .values({
        id: "r1",
        productId: "p1",
        fullName: "acme/web",
        createdAt: T0,
      })
      .run();
    for (const [outcome, minutes] of results) {
      db.insert(scheduledCheckResults)
        .values({
          repositoryId: "r1",
          name: "audit",
          outcome,
          finishedAt: at(minutes),
        })
        .run();
    }
  }

  test("reads the results that finished in the period, with both ends", () => {
    addResults([
      ["failed", 9],
      ["passed", 10],
      ["unverified", 30],
      ["cannot_run", 60],
      ["interrupted", 61],
    ]);

    expect(
      [...history().scheduledCheckOutcomes(at(10), at(60))].toSorted(),
    ).toEqual(["cannot_run", "passed", "unverified"]);
  });

  test("skips a result with an unknown word, and says so", () => {
    addResults([
      ["unknown", 10],
      ["passed", 20],
    ]);

    expect([
      history().scheduledCheckOutcomes(at(0), at(60)),
      unreadable,
    ]).toEqual([
      ["passed"],
      ["Skipped scheduled check result row 1: outcome invalid_value"],
    ]);
  });
});
