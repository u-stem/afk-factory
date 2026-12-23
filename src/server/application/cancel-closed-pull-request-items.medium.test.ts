import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createCancelClosedPullRequestItems } from "@/server/application/cancel-closed-pull-request-items";
import type { PullRequestState } from "@/server/domain/pull-request-intake";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const PULL_REQUEST = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/pull/7",
};

let db: AppDatabase;
let state: PullRequestState | undefined;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { pullRequestReview: true },
    "api",
  );
  state = "closed";
  // PR のリポジトリは、生きているプロダクトに、同じ GitHub の ID で登録してある。
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: NOW, updatedAt: NOW });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: PULL_REQUEST.repository,
    githubId: PULL_REQUEST.repositoryId,
    createdAt: NOW,
  });
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: "item-1",
      title: "Add search",
      kind: "review",
      description: "",
      productId: null,
      repository: null,
      source: "github_pull_request",
      status: "todo",
      createdAt: NOW,
      updatedAt: NOW,
    },
    pullRequest: PULL_REQUEST,
    triggeredAt: NOW,
    headSha: "a".repeat(40),
    at: NOW,
  });
});

afterEach(() => {
  db.$client.close();
});

function round() {
  return createCancelClosedPullRequestItems({
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    store: createSqlitePullRequestIntakeStore(db),
    github: {
      readPullRequestStates: async (ids) => {
        const known = state;
        return {
          ok: true,
          value: new Map(
            known === undefined ? [] : ids.map((id) => [id, known]),
          ),
        };
      },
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

describe("a work item whose pull request was closed before it started", () => {
  test("is canceled", async () => {
    await round()();

    expect(status()).toBe("canceled");
  });

  test("keeps the reason, the factory as the one who moved it, and no run in the history", async () => {
    await round()();

    expect(history()).toEqual([
      ["todo", "canceled", "pr_closed", "factory", null],
    ]);
  });

  test("keeps the time that it was canceled as the time that it finished", async () => {
    await round()();

    expect(db.values(sql`SELECT finished_at FROM work_items`)).toEqual([
      [NOW.getTime()],
    ]);
  });

  test("stays when the pull request is open", async () => {
    state = "open";

    await round()();

    expect(status()).toBe("todo");
  });

  // GitHub に断られた PR と、消えた PR は、答えに入らない。
  test("stays when the state of the pull request is not known", async () => {
    state = undefined;

    await round()();

    expect(status()).toBe("todo");
  });

  test("is not canceled again after a person put it back, while the pull request is still closed", async () => {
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

  test("is not canceled while the pull request review is off", async () => {
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { pullRequestReview: false },
      "api",
    );

    await round()();

    expect(status()).toBe("todo");
  });
});
