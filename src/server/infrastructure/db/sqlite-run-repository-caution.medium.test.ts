import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRun } from "@/server/application/ports/run-repository";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");

function summary(cautioned: boolean): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: 1,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: 1,
    flags: cautioned ? [{ kind: "migrations", count: 1 }] : [],
  };
}

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function addWorkItem(id: string, status: NewWorkItem["status"] = "todo") {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: STARTED_AT,
    updatedAt: STARTED_AT,
  });
}

function newRun(id: string, overrides: Partial<NewRun> = {}): NewRun {
  return {
    id,
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: STARTED_AT,
    extensionRepository: null,
    extensionSha: null,
    ...overrides,
  };
}

describe("the items whose pull request needs caution", () => {
  // `item-a` に、古い順の実行を足す。`cautioned` を省いた実行は、変更の要約を持たない。
  function setUpRuns(
    seeds: readonly {
      readonly prNumber: number | null;
      readonly cautioned?: boolean;
    }[],
  ) {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    for (const [index, seed] of seeds.entries()) {
      const id = `run-${index + 1}`;
      repository.add(
        newRun(id, {
          attempt: index + 1,
          startedAt: new Date(STARTED_AT.getTime() + index),
        }),
      );
      repository.update(id, {
        prNumber: seed.prNumber,
        ...(seed.cautioned === undefined
          ? {}
          : { changeSummary: summary(seed.cautioned) }),
      });
    }
    return repository;
  }

  const isCautioned = (repository: ReturnType<typeof setUpRuns>) =>
    repository.listCautioned(["item-a"]).has("item-a");

  test("follow a later fix run that has its own summary", () => {
    const repository = setUpRuns([
      { prNumber: 7, cautioned: true },
      { prNumber: 7, cautioned: false },
    ]);

    expect(isCautioned(repository)).toBe(false);
  });

  test("follow the run before when the latest run has none", () => {
    const repository = setUpRuns([
      { prNumber: 7, cautioned: true },
      { prNumber: 7 },
    ]);

    expect(isCautioned(repository)).toBe(true);
  });

  test("do not follow the pull request before the retry", () => {
    const repository = setUpRuns([
      { prNumber: 7, cautioned: true },
      { prNumber: 8 },
    ]);

    expect(isCautioned(repository)).toBe(false);
  });

  test("leave out an item whose latest run has no pull request", () => {
    const repository = setUpRuns([
      { prNumber: 7, cautioned: true },
      { prNumber: null },
    ]);

    expect(isCautioned(repository)).toBe(false);
  });

  test("skips a stored value that cannot be read, and logs it once", () => {
    const repository = setUpRuns([
      { prNumber: 7, cautioned: true },
      { prNumber: 7 },
    ]);
    db.run(sql`UPDATE runs SET change_summary = 'broken' WHERE id = 'run-2'`);
    const lines: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((line) => {
      lines.push(String(line));
    });
    try {
      const first = isCautioned(repository);
      isCautioned(repository);

      expect({ first, lines }).toEqual({
        first: true,
        lines: ["Unreadable change summary in run run-2"],
      });
    } finally {
      spy.mockRestore();
    }
  });

  test("reads only the items that were asked for", () => {
    const repository = setUpRuns([{ prNumber: 7, cautioned: true }]);

    expect(repository.listCautioned(["item-b"]).size).toBe(0);
  });

  test("reads nothing when no item is asked for", () => {
    const repository = setUpRuns([{ prNumber: 7, cautioned: true }]);

    expect(repository.listCautioned([]).size).toBe(0);
  });
});

describe("the reasons of the post-PR review requested automatically", () => {
  test("are empty for a run that has not requested one", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")?.autoReviewReasons).toBeNull();
  });

  test("read back the reasons that were written", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {
      autoReviewReasons: ["caution", "many_lines"],
    });

    expect(repository.findById("run-1")?.autoReviewReasons).toEqual([
      "caution",
      "many_lines",
    ]);
  });

  test("read a stored value that cannot be read back as no record", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET auto_review_reasons = '{' WHERE id = 'run-1'`);

    expect(repository.findById("run-1")?.autoReviewReasons).toBeNull();
  });
});
