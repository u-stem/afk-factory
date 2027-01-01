import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createAddProposalItems } from "@/server/application/add-proposal-items";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { audits } from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const HOUR_MS = 60 * 60 * 1000;

let db: AppDatabase;
let now: Date;
let auditCount: number;

beforeEach(() => {
  db = openTestDatabase();
  now = new Date("2026-12-01T00:00:00.000Z");
  auditCount = 0;
  products().add({
    id: "factory",
    name: "Factory",
    createdAt: now,
    updatedAt: now,
  });
  products().addRepository({
    id: "repository-1",
    productId: "factory",
    fullName: "acme/factory",
    githubId: null,
    createdAt: now,
  });
});

afterEach(() => {
  db.$client.close();
});

const items = () => createSqliteWorkItemRepository(db);
const products = () =>
  createSqliteProductRepository(db, {
    clock: { now: () => now },
    entry: "api",
  });

function addItem(id: string, source: "ui" | "audit") {
  items().add({
    id,
    title: id,
    kind: source === "audit" ? "investigation" : "feature",
    description: "",
    productId: null,
    repository: null,
    source,
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt: now,
    updatedAt: now,
  });
}

// 作業を1つ始めて1時間で終え、その1時間後に、監査が同じ案を挙げる。続けて、案からタスクを足す処理を流す。
function workAndAudit() {
  auditCount += 1;
  const [work, audit, run] = ["work", "audit", "run"].map(
    (name) => `${name}-${auditCount}`,
  );
  if (work === undefined || audit === undefined || run === undefined) return;
  addItem(work, "ui");
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: run,
    workItemId: work,
    attempt: 1,
    repository: "acme/blog",
    branch: work,
    startedAt: now,
  });
  now = new Date(now.getTime() + HOUR_MS);
  addItem(audit, "audit");
  db.insert(audits)
    .values({
      workItemId: audit,
      runId: run,
      mergeCommitSha: "a".repeat(40),
      createdAt: now,
    })
    .run();
  now = new Date(now.getTime() + HOUR_MS);
  const change = { at: now, actor: "factory", runId: null } as const;
  items().setStatus(audit, "todo", "running", { ...change, reason: "start" });
  items().finish(audit, "running", "done", {
    ...change,
    reason: "audit_recorded",
    auditSightings: [
      {
        index: 0,
        severity: "minor",
        stage: "レビュー",
        target: "ファクトリーの仕組み",
        proposal: { kind: "new", title: "Show the diff to the review" },
        aspect: null,
      },
    ],
  });
  createAddProposalItems({
    proposals: createSqliteAuditProposalStore(db),
    links: createSqliteAuditProposalLinkStore(db),
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        auditItemDestination: {
          productId: "factory",
          repository: "acme/factory",
        },
      }),
    },
    products: products(),
    clock: { now: () => now },
    idGenerator: { generate: () => `fix-${auditCount}` },
    onItemsAdded: () => {},
    log: () => {},
  })();
}

// 案から足したタスクの ID と状態。足した順。
const fixes = () =>
  db.values(
    sql`SELECT id, status FROM work_items WHERE source = 'audit_proposal' ORDER BY number`,
  );

function finishFix(id: string) {
  now = new Date(now.getTime() + HOUR_MS);
  items().finish(id, "todo", "done", {
    at: now,
    actor: "human",
    reason: "no_change_needed",
    runId: null,
  });
  now = new Date(now.getTime() + HOUR_MS);
}

// タスクを削除し、戻せる期間が過ぎたものとして、完全に消す。
function purge(id: string) {
  items().markDeleted(id, now);
  items().purgeDeletedBefore(now.getTime(), now.getTime());
}

describe("the tasks of a proposal that keeps coming", () => {
  test("start with the second audit, and stay one while the task is open", () => {
    workAndAudit();
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([["fix-2", "todo"]]);
  });

  test("do not start with the first audit", () => {
    workAndAudit();

    expect(fixes()).toEqual([]);
  });

  test("do not come again with one audit of the work after the fix", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    workAndAudit();

    expect(fixes()).toEqual([["fix-2", "done"]]);
  });

  test("come again with the second audit of the work after the fix", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([
      ["fix-2", "done"],
      ["fix-4", "todo"],
    ]);
  });

  // 着手した後のタスクは、中止でやめる。着手する前のタスクには、中止がない。
  test("stop for good when a person cancels the task", () => {
    workAndAudit();
    workAndAudit();
    const change = { at: now, actor: "human", runId: null } as const;
    items().setStatus("fix-2", "todo", "running", {
      ...change,
      reason: "start",
    });
    items().finish("fix-2", "running", "canceled", {
      ...change,
      reason: "cancel",
    });
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([["fix-2", "canceled"]]);
  });

  test("stop for good when a person deletes the task before it starts", () => {
    workAndAudit();
    workAndAudit();
    items().markDeleted("fix-2", now);
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([["fix-2", "todo"]]);
  });

  test("stay stopped after the deleted task is purged", () => {
    workAndAudit();
    workAndAudit();
    purge("fix-2");
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([]);
  });

  // 直す前の2回を数え続けると、次の監査だけで、もう一度タスクになる。
  test("do not come again with one audit after the finished task is purged", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    purge("fix-2");
    workAndAudit();

    expect(fixes()).toEqual([]);
  });

  test("keep counting the audits of the work after the fix when the finished task is purged", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    workAndAudit();
    purge("fix-2");
    workAndAudit();

    expect(fixes()).toEqual([["fix-4", "todo"]]);
  });

  test("start over when the audits and the finished task are purged", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    purge("audit-1");
    purge("audit-2");
    purge("fix-2");
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([["fix-4", "todo"]]);
  });

  test("keep every sighting when a task of no proposal is purged", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    addItem("other", "ui");
    purge("other");

    expect(
      db.values(sql`SELECT work_item_id FROM audit_proposal_sightings`),
    ).toEqual([["audit-1"], ["audit-2"]]);
  });

  test("follow the newest task when an older one is purged", () => {
    workAndAudit();
    workAndAudit();
    finishFix("fix-2");
    workAndAudit();
    workAndAudit();
    purge("fix-2");
    workAndAudit();

    expect(fixes()).toEqual([["fix-4", "todo"]]);
  });

  test("come again after a person restores the deleted task and it is done", () => {
    workAndAudit();
    workAndAudit();
    items().markDeleted("fix-2", now);
    items().restore("fix-2", now);
    finishFix("fix-2");
    workAndAudit();
    workAndAudit();

    expect(fixes()).toEqual([
      ["fix-2", "done"],
      ["fix-4", "todo"],
    ]);
  });
});
