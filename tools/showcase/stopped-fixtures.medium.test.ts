import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { livePausedRuns } from "@/server/application/paused-runs";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

import { seedStoppedItem } from "./stopped-fixtures";

const NOW = new Date("2026-12-15T09:00:00.000Z");
const TARGET = {
  id: "item-stopped",
  productId: "product-store",
  repository: "acme/store-web",
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  // タスクを置く先のプロダクトと、そのリポジトリ。
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({
    id: TARGET.productId,
    name: "ストア",
    createdAt: NOW,
    updatedAt: NOW,
  });
  products.addRepository({
    id: "repository-store-web",
    productId: TARGET.productId,
    fullName: TARGET.repository,
    githubId: null,
    createdAt: NOW,
  });
});

afterEach(() => {
  db.$client.close();
});

describe("seedStoppedItem", () => {
  test("adds a paused item", () => {
    seedStoppedItem(db, NOW, TARGET);

    expect(createSqliteWorkItemRepository(db).findById(TARGET.id)?.status).toBe(
      "paused",
    );
  });

  test("adds a run that the stop of the factory paused", () => {
    seedStoppedItem(db, NOW, TARGET);

    expect(createSqliteRunRepository(db).listPaused()[0]?.pauseReason).toBe(
      "factory_stopped",
    );
  });

  test("adds a run that the factory has not resumed yet", () => {
    seedStoppedItem(db, NOW, TARGET);

    expect(createSqliteRunRepository(db).listPaused()[0]?.autoResumes).toBe(0);
  });

  test("adds a run that no person asked to resume", () => {
    seedStoppedItem(db, NOW, TARGET);

    expect(
      livePausedRuns({
        runs: createSqliteRunRepository(db),
        workItems: createSqliteWorkItemRepository(db),
      })[0]?.resumeRequestedAt,
    ).toBeNull();
  });
});
