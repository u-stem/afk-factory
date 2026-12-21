import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createCancelClosedIssueItems } from "@/server/application/cancel-closed-issue-items";
import type { IssueState } from "@/server/application/ports/github-issues";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const ISSUE = {
  id: "I_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/issues/7",
};

let db: AppDatabase;
let state: IssueState;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { issueIntake: true },
    "api",
  );
  state = "closed";
  // Issue のリポジトリは、生きているプロダクトに、同じ GitHub の ID で登録してある。
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: NOW, updatedAt: NOW });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: ISSUE.repository,
    githubId: ISSUE.repositoryId,
    createdAt: NOW,
  });
  createSqliteIssueIntakeStore(db, () => {}).addItem({
    item: {
      id: "item-1",
      title: "Add search",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      source: "github_issue",
      status: "todo",
      createdAt: NOW,
      updatedAt: NOW,
    },
    issue: ISSUE,
    labeledAt: NOW,
    at: NOW,
  });
});

afterEach(() => {
  db.$client.close();
});

function round() {
  return createCancelClosedIssueItems({
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    store: createSqliteIssueIntakeStore(db, () => {}),
    github: {
      readIssueStates: async (ids) => ({
        ok: true,
        value: new Map(ids.map((id) => [id, state])),
      }),
    },
    workItems: createSqliteWorkItemRepository(db),
    clock: { now: () => NOW },
    log: () => undefined,
    onError: () => undefined,
  });
}

function status(): unknown {
  return db.values(sql`SELECT status FROM work_items`)[0]?.[0];
}

function history(): unknown[][] {
  return db.values(
    sql`SELECT from_status, to_status, reason, actor, run_id FROM work_item_status_changes`,
  );
}

describe("a work item whose Issue was closed before it started", () => {
  test("is canceled", async () => {
    await round()();

    expect(status()).toBe("canceled");
  });

  test("keeps the reason, the factory as the one who moved it, and no run in the history", async () => {
    await round()();

    expect(history()).toEqual([
      ["todo", "canceled", "issue_closed", "factory", null],
    ]);
  });

  test("keeps the time that it was canceled as the time that it finished", async () => {
    await round()();

    expect(db.values(sql`SELECT finished_at FROM work_items`)).toEqual([
      [NOW.getTime()],
    ]);
  });

  test("stays when the Issue is open", async () => {
    state = "open";

    await round()();

    expect(status()).toBe("todo");
  });

  test("is not canceled again after a person put it back, while the Issue is still closed", async () => {
    const run = round();
    await run();
    createSqliteWorkItemRepository(db).setStatus("item-1", "canceled", "todo", {
      at: NOW,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    await run();

    expect(status()).toBe("todo");
  });

  test("is not canceled when it has a run", async () => {
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'feature/afk-1', 'preparing', 0, 'failed', 0, 0, 0)`,
    );

    await round()();

    expect(status()).toBe("todo");
  });

  test("is not canceled when its repository is no longer registered", async () => {
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).removeRepository("p1", "r1", true);

    await round()();

    expect(status()).toBe("todo");
  });

  test("is not canceled while the intake of Issues is off", async () => {
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { issueIntake: false },
      "api",
    );

    await round()();

    expect(status()).toBe("todo");
  });
});
