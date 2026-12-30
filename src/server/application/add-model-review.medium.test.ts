import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import { createAddModelReview } from "@/server/application/add-model-review";
import type { RunLaunch } from "@/server/domain/run-launch";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteModelReviewStore } from "@/server/infrastructure/db/sqlite-model-review-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { migratedTemplate } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-22T00:00:00.000Z");
const MODEL = "claude-opus-5-6";

let folder: string;
let path: string;
let db: AppDatabase;
let ids: number;

function products() {
  return createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
}

function chooseDestination() {
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { auditItemDestination: { productId: "p1", repository: "acme/factory" } },
    "api",
  );
}

function addLaunch(models: Partial<RunLaunch>) {
  createSqliteRunLaunchRepository(db).add(
    {
      runId: "run-1",
      label: "implementing",
      claudeCodeVersion: null,
      initializedAt: NOW,
      telemetryKey: null,
      requestedModel: "opus",
      requestedEffort: null,
      model: MODEL,
      usedModels: [MODEL],
      callTotals: null,
      ...models,
    },
    { sessionId: "session-1", toolSet: "work" },
  );
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "afk-model-review-"));
  path = join(folder, "test.sqlite");
  // 開き直せるように、ファイルの DB を使う。テンプレートから始め、マイグレーションを当て直さない。
  await Bun.write(path, migratedTemplate());
  db = openDatabase(path, { backup: false });
  ids = 0;
  products().add({ id: "p1", name: "Factory", createdAt: NOW, updatedAt: NOW });
  products().addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/factory",
    githubId: null,
    createdAt: NOW,
  });
  createSqliteWorkItemRepository(db).add({
    id: "item-ran",
    title: "Ran",
    kind: "feature",
    description: "",
    productId: "p1",
    repository: "acme/factory",
    source: "ui",
    status: "done",
    createdAt: NOW,
    updatedAt: NOW,
  });
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-ran",
    attempt: 1,
    repository: "acme/factory",
    branch: "feature/afk-1",
    startedAt: NOW,
  });
});

afterEach(() => {
  db.$client.close();
  rmSync(folder, { recursive: true, force: true });
});

async function round() {
  const errors: unknown[] = [];
  await createAddModelReview({
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    products: products(),
    reviews: createSqliteModelReviewStore(db),
    clock: { now: () => NOW },
    idGenerator: { generate: () => `review-${(ids += 1)}` },
    isStopped: () => false,
    log: () => {},
    onError: (error) => {
      errors.push(error);
    },
  })();
  expect(errors).toEqual([]);
}

function reviewItems() {
  return db.values(
    sql`SELECT title, kind, status, product_id, repository FROM work_items WHERE source = 'improvement'`,
  );
}

const ONE_ITEM = [
  [
    `新しいモデルに合わせて指示を見直す: ${MODEL}`,
    "chore",
    "on_hold",
    "p1",
    "acme/factory",
  ],
];

describe("asking to review the instructions over a real database", () => {
  test("adds one held item for a new model", async () => {
    chooseDestination();
    addLaunch({});

    await round();

    expect(reviewItems()).toEqual(ONE_ITEM);
  });

  test("adds no second item when it runs again", async () => {
    chooseDestination();
    addLaunch({});

    await round();
    addLaunch({});
    await round();

    expect(reviewItems()).toEqual(ONE_ITEM);
  });

  test("adds no second item after the database is opened again", async () => {
    chooseDestination();
    addLaunch({});
    await round();

    db.$client.close();
    db = openDatabase(path, { backup: false });
    await round();

    expect(reviewItems()).toEqual(ONE_ITEM);
  });

  test("adds no second item after the item is purged", async () => {
    chooseDestination();
    addLaunch({});
    await round();
    const items = createSqliteWorkItemRepository(db);
    items.markDeleted("review-1", NOW);
    items.purgeDeletedBefore(NOW.getTime() + 1, NOW.getTime() + 1);

    await round();

    expect(reviewItems()).toEqual([]);
  });

  test("adds nothing for the models recorded before the migration", async () => {
    chooseDestination();
    addLaunch({});
    // 導入の時点の DB を、表を埋めるマイグレーションを、もう一度流して作る。
    db.$client.run(
      await Bun.file(
        join(
          import.meta.dir,
          "../infrastructure/db/migrations/0137_fill_reviewed_models.sql",
        ),
      ).text(),
    );

    await round();

    expect(reviewItems()).toEqual([]);
  });

  test("adds nothing for a model that only the helper calls used", async () => {
    chooseDestination();
    addLaunch({ usedModels: ["claude-haiku-5-5", MODEL] });

    await round();

    expect(reviewItems()).toEqual(ONE_ITEM);
  });

  test("adds nothing while no destination is chosen", async () => {
    addLaunch({});

    await round();

    expect(reviewItems()).toEqual([]);
  });

  test("adds the item after a destination is chosen", async () => {
    addLaunch({});
    await round();

    chooseDestination();
    await round();

    expect(reviewItems()).toEqual(ONE_ITEM);
  });

  test("starts no run and leaves nothing waiting to start", async () => {
    chooseDestination();
    addLaunch({});

    await round();

    expect([
      db.values(sql`SELECT id FROM runs`),
      db.values(sql`SELECT id FROM work_items WHERE status = 'todo'`),
    ]).toEqual([[["run-1"]], []]);
  });
});
