import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { AUDIT_WINDOW_MS } from "@/server/domain/merged-audit";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteMergedAuditStore } from "@/server/infrastructure/db/sqlite-merged-audit-store";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

import { seedAuditableItem } from "./auditable-fixtures";

const NOW = new Date("2026-12-15T09:00:00.000Z");
const TARGET = { productId: "product-store", repository: "acme/store-web" };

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

// タスクのマージの実行の ID。
function runIdOf(itemId: string): string {
  const record = createSqlitePostMergeWatchStore(db).findRecord(itemId);
  if (record === null) throw new Error("No merge record");
  return record.runId;
}

describe("seedAuditableItem", () => {
  test("adds a done item", () => {
    const id = seedAuditableItem(db, NOW, TARGET);

    expect(createSqliteWorkItemRepository(db).findById(id)?.status).toBe(
      "done",
    );
  });

  test("puts the item in the product and the repository that were given", () => {
    const id = seedAuditableItem(db, NOW, TARGET);
    const item = createSqliteWorkItemRepository(db).findById(id);

    expect([item?.productId, item?.repository]).toEqual([
      "product-store",
      "acme/store-web",
    ]);
  });

  test("leaves a merged pull request that has not been audited", () => {
    const id = seedAuditableItem(db, NOW, TARGET);

    expect(
      createSqliteMergedAuditStore(db).findCandidate(runIdOf(id)).kind,
    ).toBe("candidate");
  });

  test("keeps the pull request out of the window of the audit that the factory adds", () => {
    seedAuditableItem(db, NOW, TARGET);

    expect(
      createSqliteMergedAuditStore(db).listCandidates(
        NOW.getTime() - AUDIT_WINDOW_MS,
      ),
    ).toEqual([]);
  });
});
