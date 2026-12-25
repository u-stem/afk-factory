import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createAddImprovementProposal } from "@/server/application/add-improvement-proposal";
import type { RunChanges } from "@/server/application/ports/run-repository";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteImprovementProposalStore } from "@/server/infrastructure/db/sqlite-improvement-proposal-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRepeatedFailureSource } from "@/server/infrastructure/db/sqlite-repeated-failure-source";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-13T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const CREATED_AT = new Date("2026-11-01T00:00:00.000Z");

let db: AppDatabase;
let ids: number;

beforeEach(() => {
  db = openTestDatabase();
  ids = 0;
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({
    id: "p1",
    name: "Web",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/web",
    githubId: null,
    createdAt: CREATED_AT,
  });
});

afterEach(() => {
  db.$client.close();
});

function addItem(id: string, overrides: Partial<NewWorkItem> = {}) {
  createSqliteWorkItemRepository(db).add({
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: "p1",
    repository: "acme/web",
    source: "ui",
    status: "failed",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  });
}

const CHECKS_FAILED: RunChanges = {
  result: "failed",
  failureKind: "checks_failed",
  failureDetail: "SECRET output of the check",
  failedCheck: "lint",
  finishedAt: new Date(NOW.getTime() - DAY_MS),
};

function addFailedRun(workItemId: string, daysAgo: number) {
  ids += 1;
  const runs = createSqliteRunRepository(db);
  const id = `run-${ids}`;
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: ids,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: new Date(NOW.getTime() - daysAgo * DAY_MS),
  });
  runs.update(id, CHECKS_FAILED);
}

// 同じ失敗を、2つの作業項目にまたがって3回続ける。
function failThreeTimes(
  first: string,
  second: string,
  source: "ui" | "improvement" = "ui",
) {
  addItem(first, { source });
  addItem(second, { source });
  addFailedRun(first, 3);
  addFailedRun(second, 2);
  addFailedRun(first, 1);
}

function round() {
  const logs: string[] = [];
  const errors: unknown[] = [];
  const run = createAddImprovementProposal({
    failures: createSqliteRepeatedFailureSource(db),
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    proposals: createSqliteImprovementProposalStore(db),
    clock: { now: () => NOW },
    idGenerator: { generate: () => `proposal-${(ids += 1)}` },
    dateOf: (ms) => new Date(ms),
    isStopped: () => false,
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  return { run, logs, errors };
}

describe("adding an improvement proposal over a real database", () => {
  test("adds a held improvement item for a failure that repeats", async () => {
    failThreeTimes("item-a", "item-b");

    await round().run();

    expect(
      db.values(
        sql`SELECT kind, status, source, product_id, repository FROM work_items WHERE source = 'improvement'`,
      ),
    ).toEqual([["chore", "on_hold", "improvement", "p1", "acme/web"]]);
  });

  test("records the failure that the item came from", async () => {
    failThreeTimes("item-a", "item-b");

    await round().run();

    expect(
      db.values(
        sql`SELECT repository, failure_kind, failed_check FROM improvement_proposals`,
      ),
    ).toEqual([["acme/web", "checks_failed", "lint"]]);
  });

  test("writes the check name in the description and not the detail of the failure", async () => {
    failThreeTimes("item-a", "item-b");

    await round().run();

    expect(
      db.values(
        sql`SELECT description FROM work_items WHERE source = 'improvement'`,
      ),
    ).toEqual([[expect.stringContaining("- 通らなかった検証: `lint`")]]);
  });

  test("never writes the detail of the failure", async () => {
    failThreeTimes("item-a", "item-b");

    await round().run();

    expect(
      db.values(
        sql`SELECT count(*) FROM work_items WHERE description LIKE '%SECRET%' OR title LIKE '%SECRET%'`,
      ),
    ).toEqual([[0]]);
  });

  test("adds only one while the item is not finished", async () => {
    failThreeTimes("item-a", "item-b");
    await round().run();

    await round().run();

    expect(db.values(sql`SELECT count(*) FROM improvement_proposals`)).toEqual([
      [1],
    ]);
  });

  test("adds a proposal while an item to review the instructions is not finished", async () => {
    addItem("review", { source: "improvement", status: "on_hold" });
    failThreeTimes("item-a", "item-b");

    await round().run();

    expect(db.values(sql`SELECT count(*) FROM improvement_proposals`)).toEqual([
      [1],
    ]);
  });

  test("adds nothing when the runs that fail belong to improvement items", async () => {
    failThreeTimes("item-a", "item-b", "improvement");

    await round().run();

    expect(db.values(sql`SELECT count(*) FROM improvement_proposals`)).toEqual([
      [0],
    ]);
  });

  test("adds nothing when only one work item fails", async () => {
    addItem("item-a");
    addFailedRun("item-a", 3);
    addFailedRun("item-a", 2);
    addFailedRun("item-a", 1);

    await round().run();

    expect(db.values(sql`SELECT count(*) FROM improvement_proposals`)).toEqual([
      [0],
    ]);
  });

  test("adds nothing for failures that started before the window", async () => {
    addItem("item-a");
    addItem("item-b");
    addFailedRun("item-a", 40);
    addFailedRun("item-b", 39);
    addFailedRun("item-a", 38);

    await round().run();

    expect(db.values(sql`SELECT count(*) FROM improvement_proposals`)).toEqual([
      [0],
    ]);
  });

  test("raises no error", async () => {
    failThreeTimes("item-a", "item-b");
    const { run, errors } = round();

    await run();

    expect(errors).toEqual([]);
  });
});
