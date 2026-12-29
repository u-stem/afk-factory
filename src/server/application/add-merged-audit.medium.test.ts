import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createAddMergedAudit } from "@/server/application/add-merged-audit";
import type { RunChanges } from "@/server/application/ports/run-repository";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  AUDIT_SAMPLE_WINDOW_MS,
  AUDIT_WINDOW_MS,
} from "@/server/domain/merged-audit";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { workItemStatusChanges } from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteMergedAuditStore } from "@/server/infrastructure/db/sqlite-merged-audit-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-15T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const CREATED_AT = new Date("2026-11-01T00:00:00.000Z");

let db: AppDatabase;
let ids: number;
// 回ごとの時刻。進めると、同じ DB の次の回が、あとの時刻に動く。
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  ids = 0;
  now = NOW;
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
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { mergedAudit: true },
    "api",
  );
});

afterEach(() => {
  db.$client.close();
});

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

// ファクトリーが作って、マージされた PR を足す。
function addMerged(
  id: string,
  mergedAt: Date,
  changes: RunChanges = {},
  overrides: Partial<NewWorkItem> = {},
) {
  createSqliteWorkItemRepository(db).add({
    id: `item-${id}`,
    title: `Title of ${id}`,
    kind: "feature",
    description: `Description of ${id}`,
    productId: "p1",
    repository: "acme/web",
    source: "ui",
    status: "done",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  });
  ids += 1;
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: `item-${id}`,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: CREATED_AT,
  });
  runs.update(id, {
    prNumber: 100 + ids,
    mergeCommitSha: `${ids}`.repeat(40),
    ...changes,
  });
  db.insert(workItemStatusChanges)
    .values({
      workItemId: `item-${id}`,
      runId: id,
      fromStatus: "in_review",
      toStatus: "done",
      changedAt: mergedAt,
      reason: "pr_merged",
      actor: "factory",
    })
    .run();
}

function round(options: { at?: Date } = {}) {
  const logs: string[] = [];
  const errors: unknown[] = [];
  const run = createAddMergedAudit({
    countError: () => {},
    settings: createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    }),
    workItems: createSqliteWorkItemRepository(db),
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
    audits: createSqliteMergedAuditStore(db),
    proposals: createSqliteAuditProposalStore(db),
    clock: { now: () => options.at ?? now },
    idGenerator: { generate: () => `generated-${(ids += 1)}` },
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

function audits() {
  return db.values<[string, string, string, string]>(
    sql`SELECT a.work_item_id, a.run_id, w.source, w.status FROM audits a JOIN work_items w ON w.id = a.work_item_id ORDER BY a.created_at`,
  );
}

// 注意が必要な変更を含む PR の要約。
const CAUTION: ChangeSummary = {
  fileCount: 1,
  addedLines: 1,
  deletedLines: 0,
  binaryFileCount: 0,
  productionLines: 1,
  flags: [{ kind: "migrations", count: 1 }],
};

describe("a round of the audit", () => {
  test("adds an audit item for a merged pull request, with its record", async () => {
    addMerged("run-a", daysAgo(1));
    const { run } = round();

    await run();

    expect(
      audits().map(([, runId, source, status]) => [runId, source, status]),
    ).toEqual([["run-a", "audit", "todo"]]);
  });

  test("writes the item as an investigation in the repository of the pull request", async () => {
    addMerged("run-a", daysAgo(1));
    const { run } = round();

    await run();

    expect(
      db.values(
        sql`SELECT kind, product_id, repository FROM work_items WHERE source = 'audit'`,
      ),
    ).toEqual([["investigation", "p1", "acme/web"]]);
  });

  test("adds nothing while the setting is off", async () => {
    addMerged("run-a", daysAgo(1));
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { mergedAudit: false },
      "api",
    );
    const { run } = round();

    await run();

    expect(audits()).toEqual([]);
  });

  test("adds nothing for a merge older than the window", async () => {
    addMerged("run-a", new Date(NOW.getTime() - AUDIT_WINDOW_MS - 1));
    const { run } = round();

    await run();

    expect(audits()).toEqual([]);
  });

  test("picks the pull request that needs caution before a newer one", async () => {
    addMerged("run-new", daysAgo(1), {});
    addMerged("run-old", daysAgo(10), {
      changeSummary: CAUTION,
    });
    const { run } = round();

    await run();

    expect(audits().map(([, runId]) => runId)).toEqual(["run-old"]);
  });

  test("picks the newest pull request among those with no record", async () => {
    addMerged("run-old", daysAgo(10));
    addMerged("run-new", daysAgo(1));
    const { run } = round();

    await run();

    expect(audits().map(([, runId]) => runId)).toEqual(["run-new"]);
  });

  test("adds the audit of a setup pull request too", async () => {
    addMerged("run-a", daysAgo(1), {}, { kind: "setup" });
    const { run } = round();

    await run();

    expect(audits()).toHaveLength(1);
  });

  test("adds only one audit when the server restarts and runs a round again", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));

    await round().run();
    await round().run();

    expect(audits()).toHaveLength(1);
  });

  test("adds only one audit while the first is not finished, a day later", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));
    await round().run();
    now = new Date(now.getTime() + DAY_MS);

    await round().run();

    expect(audits()).toHaveLength(1);
  });

  test("adds the next audit a day after the first one was finished, for another pull request", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));
    await round().run();
    createSqliteWorkItemRepository(db).finish(
      audits()[0]?.[0] ?? "",
      "todo",
      "done",
      { at: now, actor: "human", reason: "confirmed", runId: null },
    );
    now = new Date(now.getTime() + AUDIT_SAMPLE_WINDOW_MS);

    await round().run();

    expect(audits().map(([, runId]) => runId)).toEqual(["run-a", "run-b"]);
  });

  test("adds no second audit within the interval even after the first was finished", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));
    await round().run();
    createSqliteWorkItemRepository(db).finish(
      audits()[0]?.[0] ?? "",
      "todo",
      "done",
      { at: now, actor: "human", reason: "confirmed", runId: null },
    );
    now = new Date(now.getTime() + AUDIT_SAMPLE_WINDOW_MS - 1);

    await round().run();

    expect(audits()).toHaveLength(1);
  });

  function finishFirstAudit() {
    createSqliteWorkItemRepository(db).finish(
      audits()[0]?.[0] ?? "",
      "todo",
      "done",
      { at: now, actor: "human", reason: "confirmed", runId: null },
    );
  }

  test("adds an audit of a caution within the interval after a sample was finished", async () => {
    addMerged("run-a", daysAgo(2));
    await round().run();
    finishFirstAudit();
    addMerged("run-b", daysAgo(1), { changeSummary: CAUTION });
    now = new Date(now.getTime() + 60 * 60 * 1000);

    await round().run();

    expect(audits().map(([, runId]) => runId)).toEqual(["run-a", "run-b"]);
  });

  test("adds no audit of a caution while the previous audit is not finished", async () => {
    addMerged("run-a", daysAgo(2), { changeSummary: CAUTION });
    addMerged("run-b", daysAgo(1), { changeSummary: CAUTION });
    await round().run();
    now = new Date(now.getTime() + 60 * 60 * 1000);

    await round().run();

    expect(audits()).toHaveLength(1);
  });

  test("adds the next audit of a caution in the next round once the first was finished", async () => {
    addMerged("run-a", daysAgo(2), { changeSummary: CAUTION });
    addMerged("run-b", daysAgo(1), { changeSummary: CAUTION });
    await round().run();
    finishFirstAudit();
    now = new Date(now.getTime() + 60 * 60 * 1000);

    await round().run();

    expect(audits()).toHaveLength(2);
  });

  test("does not start the interval of the samples from an audit of a caution", async () => {
    addMerged("run-a", daysAgo(3));
    await round().run();
    finishFirstAudit();
    now = new Date(now.getTime() + AUDIT_SAMPLE_WINDOW_MS - 2 * 60 * 60 * 1000);
    addMerged("run-b", daysAgo(0), { changeSummary: CAUTION });
    await round().run();
    createSqliteWorkItemRepository(db).finish(
      audits()[1]?.[0] ?? "",
      "todo",
      "done",
      { at: now, actor: "human", reason: "confirmed", runId: null },
    );
    addMerged("run-c", daysAgo(0));
    now = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    await round().run();

    expect(audits().map(([, runId]) => runId)).toEqual([
      "run-a",
      "run-b",
      "run-c",
    ]);
  });

  test("records the basis of each audit", async () => {
    addMerged("run-a", daysAgo(2), { changeSummary: CAUTION });
    addMerged("run-b", daysAgo(1));
    await round().run();
    finishFirstAudit();
    await round().run();

    expect(
      db.values(sql`SELECT run_id, basis FROM audits ORDER BY created_at`),
    ).toEqual([
      ["run-a", "caution"],
      ["run-b", "sample"],
    ]);
  });

  // 実行が「問題なし」で終わり、ファクトリーが進行中から完了へ直に移した監査。
  function finishByFactory() {
    const items = createSqliteWorkItemRepository(db);
    const id = audits()[0]?.[0] ?? "";
    items.setStatus(id, "todo", "running", {
      at: now,
      actor: "factory",
      reason: "start",
      runId: null,
    });
    items.finish(id, "running", "done", {
      at: now,
      actor: "factory",
      reason: "audit_clean",
      runId: null,
    });
  }

  test("adds no second audit within the interval after the factory finished the first", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));
    await round().run();
    finishByFactory();
    now = new Date(now.getTime() + AUDIT_SAMPLE_WINDOW_MS - 1);

    await round().run();

    expect(audits()).toHaveLength(1);
  });

  test("adds the next audit once the interval passed after the factory finished the first", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));
    await round().run();
    finishByFactory();
    now = new Date(now.getTime() + AUDIT_SAMPLE_WINDOW_MS);

    await round().run();

    expect(audits().map(([, runId]) => runId)).toEqual(["run-a", "run-b"]);
  });

  test("lists the proposal that the first audit raised in the description of the next audit", async () => {
    addMerged("run-a", daysAgo(1));
    addMerged("run-b", daysAgo(2));
    await round().run();
    const items = createSqliteWorkItemRepository(db);
    const first = audits()[0]?.[0] ?? "";
    items.setStatus(first, "todo", "running", {
      at: now,
      actor: "factory",
      reason: "start",
      runId: null,
    });
    items.setStatus(first, "running", "reported", {
      at: now,
      actor: "factory",
      reason: "reported",
      runId: null,
      auditSightings: [
        {
          index: 0,
          severity: "moderate",
          stage: "レビュー",
          target: "ファクトリーの仕組み",
          proposal: { kind: "new", title: "Show the diff to the review" },
          aspect: null,
        },
      ],
    });
    items.finish(first, "reported", "done", {
      at: now,
      actor: "human",
      reason: "confirmed",
      runId: null,
    });
    now = new Date(now.getTime() + AUDIT_SAMPLE_WINDOW_MS);

    await round().run();

    expect(
      db.values<[string]>(
        sql`SELECT w.description FROM work_items w JOIN audits a ON a.work_item_id = w.id WHERE a.run_id = 'run-b'`,
      )[0]?.[0],
    ).toContain("#1 [レビュー] Show the diff to the review");
  });

  test("does not audit the pull request of a deleted audit again", async () => {
    addMerged("run-a", daysAgo(1));
    await round().run();
    createSqliteWorkItemRepository(db).markDeleted(audits()[0]?.[0] ?? "", now);
    now = new Date(now.getTime() + DAY_MS);

    await round().run();

    expect(audits()).toHaveLength(1);
  });

  test("audits the pull request again once the record of its audit is gone and the window still holds", async () => {
    addMerged("run-a", daysAgo(1));
    await round().run();
    db.run(sql`DELETE FROM audits`);
    db.run(sql`DELETE FROM work_items WHERE source = 'audit'`);
    now = new Date(now.getTime() + DAY_MS);

    await round().run();

    expect(audits().map(([, runId]) => runId)).toEqual(["run-a"]);
  });

  test("writes the description with the records of the pull request", async () => {
    addMerged("run-a", daysAgo(1), { humanCommitCount: 3 });
    await round().run();

    expect(
      db.values(
        sql`SELECT description FROM work_items WHERE source = 'audit'`,
      )[0]?.[0],
    ).toContain("- 人が足したコミット: 3個");
  });
});
