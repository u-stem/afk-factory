import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { AuditDefectFinding } from "@/server/domain/audit-attribution";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditDefects,
  audits,
  products,
  workItems,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditDefectStore } from "@/server/infrastructure/db/sqlite-audit-defect-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const T1 = new Date("2026-12-01T00:00:00.000Z");
const T2 = new Date("2026-12-02T00:00:00.000Z");
const T3 = new Date("2026-12-03T00:00:00.000Z");
// 削除から30日を過ぎた時刻。
const LATE = new Date("2027-02-01T00:00:00.000Z");

const LOST: AuditDefectFinding = {
  severity: "moderate",
  title: "Saving twice loses the text",
  body: "Press save twice.",
  references: ["src/a.ts:3"],
};

const LEAK: AuditDefectFinding = {
  severity: "critical",
  title: "The key is shown",
  body: "Open the log.",
  references: [],
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function items() {
  return createSqliteWorkItemRepository(db);
}

function store() {
  return createSqliteAuditDefectStore(db);
}

function item(id: string, overrides: Partial<NewWorkItem> = {}): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "bug",
    description: "",
    productId: null,
    repository: null,
    source: "ui",
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt: T1,
    updatedAt: T1,
    ...overrides,
  };
}

// 監査のタスクを追加して、着手する。
function startAudit(id: string, overrides: Partial<NewWorkItem> = {}) {
  items().add(
    item(id, { kind: "investigation", source: "audit", ...overrides }),
  );
  items().setStatus(id, "todo", "running", {
    at: T1,
    actor: "factory",
    reason: "start",
    runId: null,
  });
}

// 監査の報告が確定する状態の変更で、不具合を書く。
function report(
  id: string,
  defects: readonly AuditDefectFinding[] | undefined,
  at: Date = T2,
) {
  items().setStatus(id, "running", "reported", {
    at,
    actor: "factory",
    reason: "reported",
    runId: null,
    ...(defects === undefined ? {} : { auditDefects: defects }),
  });
}

// 人がやり直しを選んで、もう一度着手する。
function again(id: string) {
  const change = { at: T2, runId: null } as const;
  items().setStatus(id, "reported", "todo", {
    ...change,
    actor: "human",
    reason: "retry",
  });
  items().setStatus(id, "todo", "running", {
    ...change,
    actor: "factory",
    reason: "start",
  });
}

function titles() {
  return store()
    .list()
    .map((defect) => defect.title);
}

describe("recording the defects of an audit", () => {
  test("keeps each defect open, with the time of the report", () => {
    startAudit("a1");

    report("a1", [LOST]);

    expect(store().find(1)).toEqual({
      ...LOST,
      number: 1,
      treatment: "open",
      at: T2,
      audit: { id: "a1", number: 1 },
      pullRequest: null,
      originId: null,
      product: null,
      repository: null,
      workItem: null,
    });
  });

  test("writes nothing when the change has no defects", () => {
    startAudit("a1");

    report("a1", undefined);

    expect(titles()).toEqual([]);
  });

  test("replaces the open defects of the report before", () => {
    startAudit("a1");
    report("a1", [LOST]);
    again("a1");

    report("a1", [LEAK], T3);

    expect(titles()).toEqual(["The key is shown"]);
  });

  test("keeps a defect that a person has decided on", () => {
    startAudit("a1");
    report("a1", [LOST]);
    store().setTreatment({ number: 1, treatment: "dismissed" });
    again("a1");

    report("a1", [], T3);

    expect(titles()).toEqual(["Saving twice loses the text"]);
  });

  test("keeps an open defect that has a task", () => {
    startAudit("a1");
    report("a1", [LOST]);
    store().acceptWithWorkItem({ item: item("fix"), number: 1 });
    store().setTreatment({ number: 1, treatment: "open" });
    again("a1");

    report("a1", [], T3);

    expect(titles()).toEqual(["Saving twice loses the text"]);
  });

  test("leaves the defects of another audit alone", () => {
    startAudit("a1");
    report("a1", [LOST]);
    startAudit("a2");

    report("a2", [], T3);

    expect(titles()).toEqual(["Saving twice loses the text"]);
  });
});

describe("list", () => {
  test("puts the newest first", () => {
    startAudit("a1");
    startAudit("a2");
    report("a1", [LOST], T3);

    report("a2", [LEAK], T2);

    expect(titles()).toEqual([
      "Saving twice loses the text",
      "The key is shown",
    ]);
  });
});

describe("find", () => {
  test("returns undefined for a number that does not exist", () => {
    expect(store().find(9)).toBeUndefined();
  });

  test("names the product and the repository of the audit", () => {
    db.insert(products)
      .values({ id: "p1", name: "Blog", createdAt: T1, updatedAt: T1 })
      .run();
    startAudit("a1", { productId: "p1", repository: "acme/blog" });

    report("a1", [LOST]);

    expect(store().find(1)).toMatchObject({
      product: { id: "p1", name: "Blog" },
      repository: "acme/blog",
    });
  });

  test("has no product when it was deleted", () => {
    db.insert(products)
      .values({
        id: "p1",
        name: "Blog",
        createdAt: T1,
        updatedAt: T1,
        deletedAt: T2,
      })
      .run();
    startAudit("a1", { productId: "p1" });

    report("a1", [LOST]);

    expect(store().find(1)?.product).toBeNull();
  });

  test("names the pull request that was audited and its task", () => {
    items().add(item("origin", { kind: "feature" }));
    const runRepository = createSqliteRunRepository(db);
    runRepository.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: "origin",
      attempt: 1,
      repository: "acme/blog",
      branch: "feature/origin",
      startedAt: T1,
    });
    runRepository.update("run-1", { prNumber: 7 });
    startAudit("a1");
    db.insert(audits)
      .values({
        workItemId: "a1",
        runId: "run-1",
        mergeCommitSha: "a".repeat(40),
        createdAt: T1,
      })
      .run();

    report("a1", [LOST]);

    expect(store().find(1)).toMatchObject({
      pullRequest: "acme/blog#7",
      originId: "origin",
    });
  });

  test.each([
    ["severity", { severity: "minor" }],
    ["treatment", { treatment: "later" }],
    ["referenceLines", { referenceLines: "[1]" }],
    ["referenceLines", { referenceLines: "{" }],
  ])("throws for a stored %s that is wrong", (column, values) => {
    startAudit("a1");
    report("a1", [LOST]);
    db.update(auditDefects).set(values).run();

    expect(() => store().find(1)).toThrow(
      `Invalid audit defect row 1: ${column} invalid_value`,
    );
  });

  test("throws when the state of the added task is wrong", () => {
    startAudit("a1");
    report("a1", [LOST]);
    store().acceptWithWorkItem({ item: item("fix"), number: 1 });
    db.update(workItems)
      .set({ status: "lost" })
      .where(eq(workItems.id, "fix"))
      .run();

    expect(() => store().find(1)).toThrow(
      "Invalid audit defect row 1: fixWorkItemId invalid_value",
    );
  });
});

describe("setTreatment", () => {
  test("writes the treatment", () => {
    startAudit("a1");
    report("a1", [LOST]);

    store().setTreatment({ number: 1, treatment: "dismissed" });

    expect(store().find(1)?.treatment).toBe("dismissed");
  });

  test("tells that no row has the number", () => {
    expect(store().setTreatment({ number: 9, treatment: "open" })).toBe(false);
  });
});

describe("acceptWithWorkItem", () => {
  beforeEach(() => {
    startAudit("a1");
    report("a1", [LOST]);
  });

  test("adds the task and returns its number", () => {
    expect(
      store().acceptWithWorkItem({ item: item("fix"), number: 1 }),
    ).toEqual({ kind: "created", number: 2 });
  });

  test("ties the task to the defect", () => {
    store().acceptWithWorkItem({ item: item("fix"), number: 1 });

    expect(store().find(1)).toMatchObject({
      treatment: "accepted",
      workItem: { id: "fix", number: 2, status: "todo" },
    });
  });

  test("adds no second task while the first one is alive", () => {
    store().acceptWithWorkItem({ item: item("fix"), number: 1 });

    expect(
      store().acceptWithWorkItem({ item: item("again"), number: 1 }),
    ).toEqual({ kind: "already_linked" });
  });

  test.each([
    ["deleted", { deletedAt: T2 }],
    ["canceled", { status: "canceled" }],
  ])("adds another task after the first one was %s", (_case, values) => {
    store().acceptWithWorkItem({ item: item("fix"), number: 1 });
    db.update(workItems).set(values).where(eq(workItems.id, "fix")).run();

    store().acceptWithWorkItem({ item: item("again"), number: 1 });

    expect(store().find(1)?.workItem?.id).toBe("again");
  });

  test("adds nothing for a number that does not exist", () => {
    expect(
      store().acceptWithWorkItem({ item: item("fix"), number: 9 }),
    ).toEqual({ kind: "not_found" });
  });
});

describe("purging the deleted tasks", () => {
  function purge(id: string) {
    db.update(workItems)
      .set({ deletedAt: T2 })
      .where(eq(workItems.id, id))
      .run();
    items().purgeDeletedBefore(LATE.getTime(), LATE.getTime());
  }

  beforeEach(() => {
    startAudit("a1");
    report("a1", [LOST]);
    store().acceptWithWorkItem({ item: item("fix"), number: 1 });
  });

  test("deletes the defects of a purged audit", () => {
    purge("a1");

    expect(titles()).toEqual([]);
  });

  test("keeps the defect and drops the tie when its task is purged", () => {
    purge("fix");

    expect(store().find(1)).toMatchObject({
      treatment: "accepted",
      workItem: null,
    });
  });
});
