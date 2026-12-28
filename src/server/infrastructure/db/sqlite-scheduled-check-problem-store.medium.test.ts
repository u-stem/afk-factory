import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  scheduledCheckProblems,
  scheduledChecks,
} from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckProblemStore } from "@/server/infrastructure/db/sqlite-scheduled-check-problem-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 足すかの決まりは、流すユースケースのテスト(run-scheduled-checks.medium.test.ts)が、本物の保存先で確かめる。
// ここでは、行の中身と、タスクとリポジトリを消すときの行の扱いを確かめる。

const AT = new Date("2026-12-01T09:00:00.000Z");
const LATER = new Date("2026-12-02T09:00:00.000Z");
const OPTIONS = { clock: { now: () => AT }, entry: "api" } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 2つのリポジトリに、同じ名前の登録を1つずつ置く。どちらも流している最中である。
function setUp() {
  const products = createSqliteProductRepository(db, OPTIONS);
  const checks = createSqliteScheduledCheckStore(db, OPTIONS);
  const store = createSqliteScheduledCheckProblemStore(db);
  const items = createSqliteWorkItemRepository(db);
  products.add({ id: "p1", name: "store", createdAt: AT, updatedAt: AT });
  for (const name of ["web", "api"]) {
    products.addRepository({
      id: name,
      productId: "p1",
      fullName: `acme/${name}`,
      githubId: `R_${name}`,
      createdAt: AT,
    });
    checks.save({
      id: `check-${name}`,
      productId: "p1",
      repositoryId: name,
      name: "audit",
      enabled: true,
      approvedCommand: "bun audit",
      schedule: { cadence: "daily", minuteOfDay: 0 },
      passGhLogin: false,
      nextDueAt: AT,
    });
  }
  const find = (repository: "web" | "api", id: string, comparable = "bad") => {
    db.update(scheduledChecks).set({ runningAttemptId: null }).run();
    db.update(scheduledChecks)
      .set({ runningAttemptId: "a1" })
      .where(eq(scheduledChecks.repositoryId, repository))
      .run();
    return store.add({
      id: `problem-${id}`,
      attemptId: "a1",
      command: "bun audit",
      comparable,
      item: {
        id,
        title: "Fix it",
        kind: "chore",
        description: "",
        productId: "p1",
        repository: `acme/${repository}`,
        source: "scheduled_check",
        status: "todo",
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        patternReason: null,
        patternJudgedAt: null,
        startAfter: null,
        recording: false,
        createdAt: AT,
        updatedAt: AT,
      },
    });
  };
  const finish = (
    id: string,
    to: Extract<WorkItemStatus, "done" | "canceled">,
    reason: StatusChangeReason,
  ) =>
    items.finish(id, "todo", to, {
      at: AT,
      actor: "human",
      reason,
      runId: null,
    });
  const purge = (id: string) => {
    items.markDeleted(id, AT);
    items.purgeDeletedBefore(AT.getTime(), AT.getTime());
    expect(items.findById(id)).toBeUndefined();
  };
  return { products, store, items, find, finish, purge };
}

function rows() {
  return db.select().from(scheduledCheckProblems).all();
}

describe("the problems of scheduled checks", () => {
  test("keep a hash of the problem, not its text", () => {
    const { find } = setUp();

    expect(find("web", "w1", "SECRET")).toBe("item_added");

    expect(rows()).toEqual([
      {
        id: "problem-w1",
        repositoryId: "web",
        name: "audit",
        workItemId: "w1",
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        addedAt: AT,
        resolvedAt: null,
      },
    ]);
  });

  test("belong to one repository", () => {
    const { store, find } = setUp();
    find("web", "w1");

    expect(store.hasOpenItem({ repositoryId: "web", name: "audit" })).toBe(
      true,
    );
    expect(store.hasOpenItem({ repositoryId: "web", name: "x" })).toBe(false);
    expect(find("api", "w2")).toBe("item_added");
  });

  // 流す前の確かめの後に、タスクが増えるか、元に戻されることがあるため、足すときにも確かめる。
  test("are not added while an earlier item is open, even for another problem", () => {
    const { items, find } = setUp();
    find("web", "w1");

    expect(find("web", "w2", "other")).toBe("previous_open");

    expect(items.findById("w2")).toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  test("are written together with the item, or not at all", () => {
    const { items, find, finish } = setUp();
    find("web", "w1");
    finish("w1", "done", "pr_merged");
    db.update(scheduledCheckProblems).set({ id: "problem-w2" }).run();

    expect(() => find("web", "w2")).toThrow();

    expect(items.findById("w2")).toBeUndefined();
  });

  test("are resolved once, by a success of their own check", () => {
    const { store, find } = setUp();
    find("web", "w1");
    find("api", "w2");

    store.resolve({ repositoryId: "web", name: "audit" }, AT);
    store.resolve({ repositoryId: "web", name: "audit" }, LATER);

    expect(
      rows().map(({ workItemId, resolvedAt }) => [workItemId, resolvedAt]),
    ).toEqual([
      ["w1", AT],
      ["w2", null],
    ]);
  });

  test.each<
    [string, (context: ReturnType<typeof setUp>) => void, "kept" | "removed"]
  >([
    ["was not finished", () => {}, "kept"],
    [
      "was canceled",
      ({ finish }) => finish("w1", "canceled", "cancel"),
      "kept",
    ],
    [
      "needed no change",
      ({ finish }) => finish("w1", "done", "no_change_needed"),
      "kept",
    ],
    ["was fixed", ({ finish }) => finish("w1", "done", "pr_merged"), "removed"],
  ])("when an item that %s is purged", (_case, act, expected) => {
    const context = setUp();
    context.find("web", "w1");
    context.find("api", "w2");
    act(context);

    context.purge("w1");

    expect(rows().map(({ id, workItemId }) => [id, workItemId])).toEqual([
      ...(expected === "kept" ? [["problem-w1", null]] : []),
      ["problem-w2", "w2"],
    ]);
  });

  test("go with their repository, and leave the item", () => {
    const { products, items, find } = setUp();
    find("web", "w1");
    find("api", "w2");

    products.removeRepository("p1", "web", true);

    expect(rows().map(({ id }) => id)).toEqual(["problem-w2"]);
    expect(items.findById("w1")).toBeDefined();
  });

  test("go with their product when it is purged", () => {
    const { products, find } = setUp();
    find("web", "w1");
    products.markDeleted("p1", AT);

    products.purgeDeletedBefore(AT.getTime(), "factory");

    expect(rows()).toEqual([]);
  });
});
