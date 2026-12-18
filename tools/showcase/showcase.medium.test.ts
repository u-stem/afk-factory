import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { nextResume } from "@/server/domain/next-work-item";
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { systemClock } from "@/server/infrastructure/system-clock";

import { buildShowcase, type Showcase } from "./showcase";

const NOW = new Date("2026-12-19T03:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

// 見本に入れない状態。進行中の実行は、サーバーが起動のときに一時停止にするので、起動の後に書く(`docs/development/preview.md`)。
const STATUSES_WITHOUT_SHOWCASE: readonly WorkItemStatus[] = ["running"];

let root: string;
let showcase: Showcase;
let buildMs: number;
let db: AppDatabase;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afk-showcase-test-"));
  const startedAt = performance.now();
  showcase = await buildShowcase(root, NOW);
  buildMs = performance.now() - startedAt;
  db = openDatabase(showcase.places.databasePath, { backup: false });
}, 30_000);

afterAll(async () => {
  db.$client.close();
  await rm(root, { recursive: true, force: true });
});

function allItems() {
  const items = createSqliteWorkItemRepository(db);
  return [
    ...items.listUnfinished(),
    ...items.listFinished({ limit: 1000, productId: undefined }),
  ];
}

describe("buildShowcase", () => {
  test("finishes within seconds", () => {
    expect(buildMs).toBeLessThan(10_000);
  });

  test("adds the three products", () => {
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });

    expect(products.list().map((product) => product.name)).toEqual([
      "afk-factory",
      "ブログ",
      "ストア",
    ]);
  });

  test.each(
    WORK_ITEM_STATUSES.filter(
      (status) => !STATUSES_WITHOUT_SHOWCASE.includes(status),
    ),
  )("has a work item in the state %s", (status) => {
    expect(allItems().some((item) => item.status === status)).toBe(true);
  });

  test.each(WORK_ITEM_KINDS)("has a work item of the kind %s", (kind) => {
    expect(allItems().some((item) => item.kind === kind)).toBe(true);
  });

  test("keeps auto-run off", () => {
    const settings = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(settings.get().autoRun).toBe(false);
  });

  test("adds the run log files of the screens that read them", () => {
    const logged = ["review-1", "failed-1", "awaiting-input-1", "revised-1"];

    expect(
      logged.filter(
        (key) =>
          !existsSync(
            join(
              showcase.places.dataDir,
              "runs",
              showcase.ids.runs[key] ?? "",
              "agent.jsonl",
            ),
          ),
      ),
    ).toEqual([]);
  });

  test("keeps the ids the same when it builds again", async () => {
    const other = await mkdtemp(join(tmpdir(), "afk-showcase-test-"));
    try {
      const again = await buildShowcase(other, NOW);

      // 監査を頼める項目の ID だけは、撮影の見本の書き込み(`seedAuditableItem`)が、毎回新しく決める。
      const { auditable: _again, ...againItems } = again.ids.items;
      const { auditable: _first, ...firstItems } = showcase.ids.items;

      expect(againItems).toEqual(firstItems);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  }, 30_000);

  test("writes nothing the startup purge would remove", () => {
    const old = db.$client
      .query("SELECT count(*) AS count FROM work_items WHERE deleted_at <= ?")
      .get(NOW.getTime() - 30 * DAY_MS);

    expect(old).toEqual({ count: 0 });
  });
});

describe("the paths of the showcase", () => {
  test("point at ids that exist", () => {
    const known = new Set([
      ...Object.values(showcase.ids.items),
      ...Object.values(showcase.ids.products),
    ]);
    const unknown = showcase.paths.filter(({ path }) => {
      const id = /^\/(?:items|products)\/([^/?]+)/.exec(path)?.[1];
      return id !== undefined && !known.has(id);
    });

    expect(unknown).toEqual([]);
  });

  test("open the runs tab of the items that have runs", () => {
    const runs = createSqliteRunRepository(db);
    const missing = Object.entries(showcase.ids.items).filter(
      ([key, id]) =>
        runs.countByWorkItem(id) > 0 &&
        !showcase.paths.some(
          ({ template }) => template === `/items/:${key}/runs`,
        ),
    );

    expect(missing).toEqual([]);
  });

  test("skip the runs tab of the items that have none", () => {
    const runs = createSqliteRunRepository(db);
    const extra = Object.entries(showcase.ids.items).filter(
      ([key, id]) =>
        runs.countByWorkItem(id) === 0 &&
        showcase.paths.some(
          ({ template }) => template === `/items/:${key}/runs`,
        ),
    );

    expect(extra).toEqual([]);
  });

  test("have no duplicates", () => {
    const paths = showcase.paths.map(({ path }) => path);

    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe("the work the server could start from the showcase", () => {
  test("has no run in progress", () => {
    expect(createSqliteRunRepository(db).findRunning()).toBeUndefined();
  });

  test("has no change request in the queue", () => {
    expect(createSqliteChangeRequestRepository(db).listQueued()).toEqual([]);
  });

  test("has no answered stop waiting for its continuation", () => {
    expect(createSqliteInputRequestRepository(db).listAnswered()).toEqual([]);
  });

  test("has no paused run asking to resume", () => {
    const requested = createSqliteRunRepository(db)
      .listPaused()
      .filter((run) => run.resumeRequestedAt !== null);

    expect(requested).toEqual([]);
  });

  test("picks no run to resume while auto-run is off", () => {
    const paused = createSqliteRunRepository(db).listPaused();

    expect(
      nextResume(
        paused.map((run) => ({
          runId: run.id,
          requestedAtMs: run.resumeRequestedAt?.getTime() ?? null,
          autoResumeAtMs: null,
        })),
        false,
        NOW.getTime(),
      ),
    ).toBeUndefined();
  });
});
