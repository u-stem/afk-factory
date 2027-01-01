import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalSightings,
  auditProposalWorkItems,
  audits,
  changeRequestEntries,
  changeRequests,
  designRedos,
  githubComments,
  githubIssues,
  githubPosts,
  improvementProposals,
  inputRequests,
  requirementsRedos,
  runs as runsTable,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteAgentApiCallRepository } from "@/server/infrastructure/db/sqlite-agent-api-call-repository";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import { createSqliteDesignOverviewRepository } from "@/server/infrastructure/db/sqlite-design-overview-repository";
import { createSqliteDesignRefutationRepository } from "@/server/infrastructure/db/sqlite-design-refutation-repository";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { insertMockupRevision } from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteMutationTestRepository } from "@/server/infrastructure/db/sqlite-mutation-test-repository";
import { createSqlitePrClaimCheckRepository } from "@/server/infrastructure/db/sqlite-pr-claim-check-repository";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteReviewReaderRepository } from "@/server/infrastructure/db/sqlite-review-reader-repository";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRecordingRepository } from "@/server/infrastructure/db/sqlite-run-recording-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteRunScreenshotsRepository } from "@/server/infrastructure/db/sqlite-run-screenshots-repository";
import { createSqliteRunSessionRepository } from "@/server/infrastructure/db/sqlite-run-session-repository";
import {
  createSqliteWorkItemRepository,
  recordStatusChange,
} from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");
const DELETED_AT = new Date("2026-12-02T09:00:00.000Z");
const THRESHOLD = new Date("2026-11-02T09:00:00.000Z");
const CHANGED_AT = new Date("2026-12-04T09:00:00.000Z");
// 完全に消す時刻。片付けの予定の時刻になる。
const NOW_MS = Date.UTC(2026, 11, 5);

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function newItem(id: string): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "Line 1\nLine 2",
    productId: null,
    repository: null,
    source: "ui",
    status: "todo",
    causedBy: null,
    pattern: null,
    patternChosenBy: null,
    patternReason: null,
    patternHardToUndo: null,
    patternJudgedAt: null,
    startAfter: null,
    recording: false,
    docker: false,
    textUpdatedAt: null,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
  };
}

// 生きているプロダクトを1つ足す。タスクの外部キーの先にするため。
function addProduct(id: string) {
  createSqliteProductRepository(db, { clock: systemClock, entry: "api" }).add({
    id,
    name: `Name of ${id}`,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
}

// 状態を移すときの記録。テストが見るのは状態なので、理由は何でもよい。
function change(at: Date = CHANGED_AT): StatusChange {
  return { at, actor: "factory", reason: "start", runId: null };
}

function statusChanges() {
  return db.select().from(workItemStatusChanges).all();
}

function listIds(): string[] {
  return createSqliteWorkItemRepository(db)
    .listUnfinished()
    .map((item) => item.id);
}

// この接続で書き換えた行の数の累計。差を取って、書いた行の数を数える。
function totalChanges(): number {
  // `db.get` は行を配列で返すので、オブジェクトで読める `db.all` を使う。
  const [row] = db.all<{ n: number }>(sql`SELECT total_changes() AS n`);
  if (row === undefined) throw new Error("total_changes() returned no row");
  return row.n;
}

// タスク item-a と、その実行 run-1 を足す。
function withRun() {
  const repository = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  repository.add(newItem("item-a"));
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: CREATED_AT,
  });
  return { repository, runs, cleanups: createSqliteRunCleanupRepository(db) };
}

// 境目の1ミリ秒前、ちょうど、1ミリ秒後に消した行と、消していない行を作る。
function deletedAroundThreshold() {
  const repository = createSqliteWorkItemRepository(db);
  for (const id of ["before", "at", "after", "alive"]) {
    repository.add(newItem(id));
  }
  repository.markDeleted("before", new Date(THRESHOLD.getTime() - 1));
  repository.markDeleted("at", THRESHOLD);
  repository.markDeleted("after", new Date(THRESHOLD.getTime() + 1));
  return repository;
}

describe("createSqliteWorkItemRepository", () => {
  test("gives position 0 to the first item", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add(newItem("item-a"));

    expect(repository.findById("item-a")?.position).toBe(0);
  });

  test("puts a new item after the last one", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 7`);

    repository.add(newItem("item-b"));

    expect(repository.findById("item-b")?.position).toBe(8);
  });

  test("lists the items in position order", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));
    db.run(sql`UPDATE work_items SET position = 5 WHERE id = 'item-a'`);

    expect(listIds()).toEqual(["item-b", "item-a"]);
  });

  test("lists items with the same position in id order", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-b"));
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 0`);

    expect(listIds()).toEqual(["item-a", "item-b"]);
  });

  test("lists each item without the description", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));

    const summaries = repository.listUnfinished();

    expect(summaries).toEqual([
      {
        id: "item-a",
        number: 1,
        title: "Title of item-a",
        kind: "feature",
        position: 0,
        status: "todo",
        createdAt: CREATED_AT,
        startAfter: null,
        effectiveProductId: null,
        repository: null,
        source: "ui",
        finishedAt: null,
      },
      {
        id: "item-b",
        number: 2,
        title: "Title of item-b",
        kind: "feature",
        position: 1,
        status: "todo",
        createdAt: CREATED_AT,
        startAfter: null,
        effectiveProductId: null,
        repository: null,
        source: "ui",
        finishedAt: null,
      },
    ]);
  });

  test.each<["ui" | "mcp" | "cli"]>([["ui"], ["mcp"], ["cli"]])(
    "stores the source of the item (%s)",
    (source) => {
      const repository = createSqliteWorkItemRepository(db);

      repository.add({ ...newItem("item-a"), source });

      expect(repository.findById("item-a")?.source).toBe(source);
    },
  );

  test("lists the source of each unfinished item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), source: "mcp" });

    expect(repository.listUnfinished().map((item) => item.source)).toEqual([
      "mcp",
    ]);
  });

  test("lists the source of each finished item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), source: "mcp" });
    repository.finish("item-a", "todo", "canceled", change());

    expect(
      repository
        .listFinished({ limit: 10, productId: undefined })
        .map((item) => item.source),
    ).toEqual(["mcp"]);
  });

  test("stores an item on hold", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add({ ...newItem("item-a"), status: "on_hold" });

    expect(repository.findById("item-a")?.status).toBe("on_hold");
  });

  test.each<[string, (repository: WorkItemRepository) => unknown]>([
    ["finding one item", (repository) => repository.findById("item-a")],
    [
      "listing the unfinished items",
      (repository) => repository.listUnfinished(),
    ],
  ])("throws for an invalid source (%s)", (_case, read) => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET source = 'api'`);

    expect(() => read(repository)).toThrow(
      "Invalid work item row item-a: source invalid_value",
    );
  });

  test("stores the update time", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add(newItem("item-a"));

    expect(repository.findById("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("finds the whole item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    const item = repository.findById("item-a");

    expect(item).toEqual({
      ...newItem("item-a"),
      number: 1,
      position: 0,
      effectiveProductId: null,
      splitChild: false,
      finishedAt: null,
    });
  });

  test("returns the product of an alive product as the effective one", () => {
    addProduct("p");
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), productId: "p" });

    expect(repository.findById("item-a")?.effectiveProductId).toBe("p");
  });

  test("treats the product of a deleted product as undecided", () => {
    addProduct("p");
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), productId: "p" });
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("p", DELETED_AT);

    expect(repository.findById("item-a")?.effectiveProductId).toBeNull();
  });

  test("keeps the raw product of a deleted product", () => {
    addProduct("p");
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), productId: "p" });
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("p", DELETED_AT);

    expect(repository.findById("item-a")?.productId).toBe("p");
  });

  test("brings the product back when the product is restored", () => {
    addProduct("p");
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), productId: "p" });
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    products.markDeleted("p", DELETED_AT);
    products.restore("p");

    expect(repository.findById("item-a")?.effectiveProductId).toBe("p");
  });

  test("lists the chosen repository as stored", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), repository: "acme/gone" });

    expect(repository.listUnfinished().map((item) => item.repository)).toEqual([
      "acme/gone",
    ]);
  });

  test("lists the effective products", () => {
    addProduct("alive");
    addProduct("gone");
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), productId: "alive" });
    repository.add({ ...newItem("item-b"), productId: "gone" });
    repository.add(newItem("item-c"));
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("gone", DELETED_AT);

    expect(
      repository.listUnfinished().map((item) => item.effectiveProductId),
    ).toEqual(["alive", null, null]);
  });

  test("finds nothing for an unknown id", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.findById("item-x")).toBeUndefined();
  });

  test("reads back the pattern that a person chose", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), pattern: "design_first" });

    expect(repository.findById("item-a")?.pattern).toBe("design_first");
  });

  test("reads back an item without a pattern as no pattern", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(repository.findById("item-a")?.pattern).toBeNull();
  });

  test("changes the pattern and clears it again", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    const values = {
      title: "Title",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      causedBy: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      docker: false,
      updatedAt: new Date("2026-12-02T08:00:00.000Z"),
    } as const;

    repository.update("item-a", { ...values, pattern: "design_first" });
    const changed = repository.findById("item-a")?.pattern;
    repository.update("item-a", { ...values, pattern: null });

    expect([changed, repository.findById("item-a")?.pattern]).toEqual([
      "design_first",
      null,
    ]);
  });

  test("keeps the choice to keep a recording and changes it", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), recording: true });
    const added = repository.findById("item-a")?.recording;

    repository.update("item-a", {
      title: "Title",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: new Date("2026-12-02T08:00:00.000Z"),
    });

    expect([added, repository.findById("item-a")?.recording]).toEqual([
      true,
      false,
    ]);
  });

  test("keeps the choice to use Docker, also in the start candidates", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), kind: "setup", docker: true });

    expect([
      repository.findById("item-a")?.docker,
      repository.listStartCandidates().map((candidate) => candidate.docker),
    ]).toEqual([true, [true]]);
  });

  test("turns the recording off for an item that did not choose it", () => {
    const repository = createSqliteWorkItemRepository(db);
    const { recording: _omitted, ...item } = newItem("item-a");

    repository.add(item);

    expect(repository.findById("item-a")?.recording).toBe(false);
  });

  test("refuses to read a row whose pattern is not a pattern", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET pattern = 'epic'`);

    expect(() => repository.findById("item-a")).toThrow(
      "Invalid work item row item-a: pattern invalid_value",
    );
  });

  test("changes the title, kind, description, and update time", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    const changedAt = new Date("2026-12-02T08:00:00.789Z");

    repository.update("item-a", {
      title: "New title",
      kind: "bug",
      description: "New body",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: changedAt,
    });

    const item = repository.findById("item-a");
    expect({
      title: item?.title,
      kind: item?.kind,
      description: item?.description,
      updatedAt: item?.updatedAt,
    }).toEqual({
      title: "New title",
      kind: "bug",
      description: "New body",
      updatedAt: changedAt,
    });
  });

  test("keeps the cause of an item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));

    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "cause" });

    expect(repository.findById("bug")?.causedBy).toBe("cause");
  });

  test("has no cause for an item added without one", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add(newItem("item-a"));

    expect(repository.findById("item-a")?.causedBy).toBeNull();
  });

  test("changes the cause on update", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add({ ...newItem("bug"), kind: "bug" });

    repository.update("bug", {
      title: "Title",
      kind: "bug",
      description: "",
      productId: null,
      repository: null,
      causedBy: "cause",
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: UPDATED_AT,
    });

    expect(repository.findById("bug")?.causedBy).toBe("cause");
  });

  test("removes the cause on update", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "cause" });

    repository.update("bug", {
      title: "Title",
      kind: "bug",
      description: "",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: UPDATED_AT,
    });

    expect(repository.findById("bug")?.causedBy).toBeNull();
  });

  test("lists the bugs that point at an item, oldest number first", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add({ ...newItem("bug-b"), kind: "bug", causedBy: "cause" });
    repository.add({ ...newItem("bug-a"), kind: "bug", causedBy: "cause" });

    expect(repository.listDefects("cause").map((link) => link.id)).toEqual([
      "bug-b",
      "bug-a",
    ]);
  });

  test("lists the number, the title and the status of a bug that points at an item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "cause" });

    expect(repository.listDefects("cause")).toEqual([
      { id: "bug", number: 2, title: "Title of bug", status: "todo" },
    ]);
  });

  test("leaves out a bug that was deleted", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "cause" });
    repository.markDeleted("bug", DELETED_AT);

    expect(repository.listDefects("cause")).toEqual([]);
  });

  test("leaves out the bugs of another cause", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add(newItem("other"));
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "other" });

    expect(repository.listDefects("cause")).toEqual([]);
  });

  test("fails with the id of a bug whose status is not valid", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("cause"));
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "cause" });
    db.run(sql`UPDATE work_items SET status = 'unknown' WHERE id = 'bug'`);

    expect(() => repository.listDefects("cause")).toThrow(
      "Invalid work item row bug: status invalid_value",
    );
  });

  test("keeps the position, status, and creation time on update", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 3`);

    repository.update("item-a", {
      title: "New title",
      kind: "bug",
      description: "New body",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: new Date("2026-12-02T08:00:00.789Z"),
    });

    const item = repository.findById("item-a");
    expect({
      position: item?.position,
      status: item?.status,
      createdAt: item?.createdAt,
    }).toEqual({ position: 3, status: "todo", createdAt: CREATED_AT });
  });

  test.each([
    [
      "listUnfinished",
      () => createSqliteWorkItemRepository(db).listUnfinished(),
    ],
    ["findById", () => createSqliteWorkItemRepository(db).findById("item-a")],
  ])("rejects a stored row with an unknown kind (%s)", (_case, read) => {
    createSqliteWorkItemRepository(db).add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET kind = 'epic'`);

    expect(read).toThrow("Invalid work item row item-a: kind invalid_value");
  });

  test("marks an alive item as deleted", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(repository.markDeleted("item-a", DELETED_AT)).toBe(true);
  });

  test("does not mark a missing item", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.markDeleted("item-x", DELETED_AT)).toBe(false);
  });

  test("does not mark a deleted item again", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.markDeleted("item-a", DELETED_AT);

    expect(repository.markDeleted("item-a", DELETED_AT)).toBe(false);
  });

  test("leaves a deleted item out of the list", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));

    repository.markDeleted("item-a", DELETED_AT);

    expect(listIds()).toEqual(["item-b"]);
  });

  test("finds nothing for a deleted item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.markDeleted("item-a", DELETED_AT);

    expect(repository.findById("item-a")).toBeUndefined();
  });

  test("does not update a deleted item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.markDeleted("item-a", DELETED_AT);

    repository.update("item-a", {
      title: "New title",
      kind: "bug",
      description: "New body",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: DELETED_AT,
    });

    expect(db.values(sql`SELECT title FROM work_items`)).toEqual([
      ["Title of item-a"],
    ]);
  });

  test("brings back a deleted item as it was", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 3`);
    repository.markDeleted("item-a", DELETED_AT);

    repository.restore("item-a", CHANGED_AT);

    expect(repository.findById("item-a")).toEqual({
      ...newItem("item-a"),
      number: 1,
      position: 3,
      effectiveProductId: null,
      splitChild: false,
      finishedAt: null,
    });
  });

  test("restores an alive item without failing", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(repository.restore("item-a", CHANGED_AT)).toBe(true);
  });

  test("does not restore a missing item", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.restore("item-x", CHANGED_AT)).toBe(false);
  });

  test("counts a deleted item for the next position", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.markDeleted("item-a", DELETED_AT);

    repository.add(newItem("item-b"));

    expect(repository.findById("item-b")?.position).toBe(1);
  });

  test("purges the items deleted at or before the threshold", () => {
    const repository = deletedAroundThreshold();

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT id FROM work_items ORDER BY id`)).toEqual([
      ["after"],
      ["alive"],
    ]);
  });

  test("returns the number of purged items", () => {
    const repository = deletedAroundThreshold();

    expect(repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS)).toBe(2);
  });

  test("moves an item after another", () => {
    const repository = createSqliteWorkItemRepository(db);
    for (const id of ["item-a", "item-b", "item-c"]) {
      repository.add(newItem(id));
    }

    repository.move("item-c", "item-a");

    expect(listIds()).toEqual(["item-a", "item-c", "item-b"]);
  });

  test("returns moved after moving", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));

    expect(repository.move("item-b", null)).toBe("moved");
  });

  test("returns not_found for a deleted item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));
    repository.markDeleted("item-b", DELETED_AT);

    expect(repository.move("item-b", "item-a")).toBe("not_found");
  });

  test("returns anchor_not_found for a deleted anchor", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));
    repository.markDeleted("item-a", DELETED_AT);

    expect(repository.move("item-b", "item-a")).toBe("anchor_not_found");
  });

  test("writes only the rows whose position changes", () => {
    const repository = createSqliteWorkItemRepository(db);
    for (const id of ["item-a", "item-b", "item-c", "item-d"]) {
      repository.add(newItem(id));
    }
    const before = totalChanges();

    repository.move("item-c", "item-a");

    expect(totalChanges() - before).toBe(2);
  });

  test("keeps the update time when moving", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));

    repository.move("item-a", "item-b");

    expect(repository.findById("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("puts a restored item right after the item it followed", () => {
    const repository = createSqliteWorkItemRepository(db);
    for (const id of ["item-a", "item-b", "item-c"]) {
      repository.add(newItem(id));
    }
    repository.markDeleted("item-b", DELETED_AT);
    repository.move("item-a", "item-c");

    repository.restore("item-b", CHANGED_AT);

    expect(listIds()).toEqual(["item-c", "item-a", "item-b"]);
  });

  test("saves the product of an item", () => {
    addProduct("p");
    const repository = createSqliteWorkItemRepository(db);

    repository.add({ ...newItem("item-a"), productId: "p" });

    expect(repository.findById("item-a")?.productId).toBe("p");
  });

  test("changes the product of an item", () => {
    addProduct("p");
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.update("item-a", {
      title: "Title of item-a",
      kind: "feature",
      description: "Line 1\nLine 2",
      productId: "p",
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: UPDATED_AT,
    });

    expect(repository.findById("item-a")?.productId).toBe("p");
  });

  test("saves the repository of an item", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add({ ...newItem("item-a"), repository: "acme/web" });

    expect(repository.findById("item-a")?.repository).toBe("acme/web");
  });

  test("changes the repository of an item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.update("item-a", {
      title: "Title of item-a",
      kind: "feature",
      description: "Line 1\nLine 2",
      productId: null,
      repository: "acme/api",
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: UPDATED_AT,
    });

    expect(repository.findById("item-a")?.repository).toBe("acme/api");
  });

  test("refuses a product that does not exist", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(() =>
      repository.add({ ...newItem("item-a"), productId: "missing" }),
    ).toThrow("FOREIGN KEY constraint failed");
  });
});

describe("number", () => {
  test("numbers items in the order they were added", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("a"));
    repository.add(newItem("b"));

    expect(repository.listUnfinished().map((item) => item.number)).toEqual([
      1, 2,
    ]);
  });

  test("does not reuse the number of a purged item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("a"));
    repository.markDeleted("a", DELETED_AT);
    // 基準を削除の時刻より後にして、"a" が確実に消えるようにする。
    repository.purgeDeletedBefore(DELETED_AT.getTime() + 1, NOW_MS);

    repository.add(newItem("b"));

    expect(repository.findById("b")?.number).toBe(2);
  });

  test("sets the status when the current one matches", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.setStatus("item-a", "todo", "running", change());

    expect(repository.findById("item-a")?.status).toBe("running");
  });

  test("returns true after setting the status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(repository.setStatus("item-a", "todo", "running", change())).toBe(
      true,
    );
  });

  test("does not set the status when the current one differs", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.setStatus("item-a", "running", "in_review", change());

    expect(repository.findById("item-a")?.status).toBe("todo");
  });

  test("returns false when the current status differs", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(
      repository.setStatus("item-a", "running", "in_review", change()),
    ).toBe(false);
  });

  test("returns false for a missing item", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.setStatus("missing", "todo", "running", change())).toBe(
      false,
    );
  });

  test("keeps updated_at when setting the status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.setStatus("item-a", "todo", "running", change());

    expect(repository.findById("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("lists the start candidates in position order", () => {
    const repository = createSqliteWorkItemRepository(db);
    for (const id of ["item-a", "item-b", "item-c"]) {
      repository.add(newItem(id));
    }
    repository.move("item-c", null);

    expect(repository.listStartCandidates().map((item) => item.id)).toEqual([
      "item-c",
      "item-a",
      "item-b",
    ]);
  });

  test("leaves the deleted items out of the start candidates", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));
    repository.markDeleted("item-a", DELETED_AT);

    expect(repository.listStartCandidates().map((item) => item.id)).toEqual([
      "item-b",
    ]);
  });

  test("returns the raw product and repository of a start candidate", () => {
    const repository = createSqliteWorkItemRepository(db);
    addProduct("product-a");
    repository.add({
      ...newItem("item-a"),
      productId: "product-a",
      repository: "acme/web",
    });

    expect(repository.listStartCandidates()).toEqual([
      {
        id: "item-a",
        position: 0,
        kind: "feature",
        status: "todo",
        productId: "product-a",
        repository: "acme/web",
        awaitsPatternJudgement: true,
        startAfter: null,
        docker: false,
      },
    ]);
  });

  test("marks a waiting Issue item that nobody judged as awaiting the pattern judgement", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), source: "github_issue" });

    expect(
      repository
        .listStartCandidates()
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([true]);
  });

  test("does not mark an Issue item once the attempt was made for its text", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), source: "github_issue" });
    repository.markPatternJudged("item-a", UPDATED_AT);

    expect(
      repository
        .listStartCandidates()
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([false]);
  });

  test("does not mark an Issue item that the factory chose a pattern for", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), source: "github_issue" });
    repository.chooseRoutedPattern("item-a", UPDATED_AT, {
      kind: "feature",
      pattern: "requirements_first",
      reason: null,
      hardToUndo: null,
    });

    expect(
      repository
        .listStartCandidates()
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([false]);
  });

  test("does not mark an item from a source that is not routed", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), source: "improvement" });

    expect(
      repository
        .listStartCandidates()
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([false]);
  });

  test.each([
    ["source", "source = 'unknown'"],
    ["pattern", "pattern = 'unknown'"],
    ["patternChosenBy", "pattern_chosen_by = 'unknown'"],
  ])("throws for a start candidate with an invalid %s", (field, assignment) => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql.raw(`UPDATE work_items SET ${assignment}`));

    expect(() => repository.listStartCandidates()).toThrow(
      `Invalid work item row item-a: ${field} invalid_value`,
    );
  });

  test("lists the kind of a start candidate", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), kind: "setup" });

    expect(repository.listStartCandidates().map((item) => item.kind)).toEqual([
      "setup",
    ]);
  });

  test("throws for a start candidate with an invalid kind", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET kind = 'unknown'`);

    expect(() => repository.listStartCandidates()).toThrow(
      "Invalid work item row item-a: kind invalid_value",
    );
  });

  test("names both fields of a start candidate with an invalid kind and status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET kind = 'unknown', status = 'unknown'`);

    expect(() => repository.listStartCandidates()).toThrow(
      "Invalid work item row item-a: kind invalid_value, status invalid_value",
    );
  });

  test("throws for a start candidate with an invalid status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET status = 'unknown'`);

    expect(() => repository.listStartCandidates()).toThrow(
      "Invalid work item row item-a: status invalid_value",
    );
  });

  test("counts the items in a status", () => {
    const repository = createSqliteWorkItemRepository(db);
    for (const id of ["item-a", "item-b", "item-c"]) {
      repository.add(newItem(id));
    }
    repository.setStatus("item-a", "todo", "running", change());
    repository.setStatus("item-a", "running", "in_review", change());
    repository.setStatus("item-b", "todo", "running", change());
    repository.setStatus("item-b", "running", "in_review", change());

    expect(repository.countByStatus("in_review")).toBe(2);
  });

  test("counts only the items of the given kinds in a status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), kind: "investigation" });
    repository.add({ ...newItem("item-b"), kind: "review" });
    repository.add(newItem("item-c"));

    expect(repository.countByStatus("todo", ["investigation"])).toBe(1);
  });

  test("counts the items of every kind when no kinds are given", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("item-a"), kind: "investigation" });
    repository.add({ ...newItem("item-b"), kind: "review" });

    expect(repository.countByStatus("todo")).toBe(2);
  });

  test("leaves the deleted items out of the count by status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));
    repository.markDeleted("item-a", DELETED_AT);

    expect(repository.countByStatus("todo")).toBe(1);
  });

  test("purges the runs of the purged items", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT id FROM runs`)).toEqual([["run-of-alive"]]);
  });

  test("purges the extra agent sessions of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteRunSessionRepository(db).save({
        runId: `run-of-${id}`,
        role: "pre_review",
        sessionId: `session-of-${id}`,
        costUsd: 0.5,
        settledCostUsd: 0,
        activeMs: 1000,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_sessions`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the agent launches of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteRunLaunchRepository(db).add(
        {
          runId: `run-of-${id}`,
          label: "implementing",
          claudeCodeVersion: "2.1.348",
          initializedAt: CREATED_AT,
          telemetryKey: null,
          requestedModel: null,
          requestedEffort: null,
          model: null,
          usedModels: null,
          callTotals: null,
        },
        { sessionId: "session-1", toolSet: "work" },
      );
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_launches`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the model call records of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteAgentApiCallRepository(db).addAll(
        `run-of-${id}`,
        `launch-of-${id}`,
        [
          {
            kind: "request",
            sequence: 0,
            occurredAt: CREATED_AT.getTime(),
            model: "claude-opus-4-8",
            querySource: "sdk",
            effort: null,
            agentId: null,
            costUsdMicros: 100,
            inputTokens: 1,
            outputTokens: 2,
            cacheReadTokens: 3,
            cacheCreationTokens: 4,
            contextWindowSize: 1000,
            durationMs: 50,
            statusCode: null,
            errorType: null,
          },
        ],
      );
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_api_calls`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the refutations of the designs of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteDesignRefutationRepository(db).start({
        runId: `run-of-${id}`,
        draft: { summary: "S", approach: "A", files: [], openQuestions: [] },
        draftCostUsd: 1,
        draftActiveMs: 1000,
        createdAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_design_refutations`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the overviews of the designs of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteDesignOverviewRepository(db).record({
        runId: `run-of-${id}`,
        overview: { ...PLAIN_OVERVIEW, requirementPoints: [] },
        createdAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_design_overviews`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the mockups of the designs of the purged runs, with their revisions, and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteDesignMockupRepository(db).record({
        runId: `run-of-${id}`,
        outcome: "failed",
        reason: "no_mockup",
        costUsd: 0.4,
        activeMs: 1000,
        createdAt: CREATED_AT,
      });
      insertMockupRevision(db, {
        runId: `run-of-${id}`,
        note: "Move the box.",
        entry: null,
        places: [],
        requestedAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect([
      db.values(sql`SELECT run_id FROM run_design_mockups`),
      db.values(sql`SELECT run_id FROM run_mockup_revisions`),
    ]).toEqual([[["run-of-alive"]], [["run-of-alive"]]]);
  });

  test("purges the pre-PR reviews of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqlitePrePrReviewRepository(db).record({
        runId: `run-of-${id}`,
        headSha: "a".repeat(40),
        outcome: "skipped",
        reason: "empty_diff",
        report: null,
        costUsd: 0,
        activeMs: 0,
        outsideReadCount: 0,
        forcedReason: null,
        createdAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM pre_pr_reviews`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the readers and the coordinations of the pre-PR reviews of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    const readers = createSqliteReviewReaderRepository(db);
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      const at = { runId: `run-of-${id}`, headSha: "a".repeat(40) };
      readers.plan(at, [["acceptance", "impact"]], CREATED_AT);
      readers.saveCoordination(at, {
        coordination: { outcome: "not_started" },
        costUsd: 0,
        activeMs: 0,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect([
      db.values(sql`SELECT run_id FROM pre_pr_review_readers`),
      db.values(sql`SELECT run_id FROM pre_pr_review_coordinations`),
    ]).toEqual([[["run-of-alive"]], [["run-of-alive"]]]);
  });

  test("purges the fixes of the pre-PR review findings of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqlitePrePrReviewRepository(db).startFix({
        runId: `run-of-${id}`,
        headSha: "a".repeat(40),
        createdAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM pre_pr_review_fixes`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the later resolutions of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqlitePrePrReviewRepository(db).saveLaterResolutions(
        `run-of-${id}`,
        "a".repeat(40),
        [{ finding: 1, commit: "b".repeat(40) }],
        CREATED_AT,
      );
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM pre_pr_later_resolutions`)).toEqual(
      [["run-of-alive"]],
    );
  });

  test("purges the mutation tests of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteMutationTestRepository(db).save({
        runId: `run-of-${id}`,
        headSha: "a".repeat(40),
        createdAt: CREATED_AT,
        state: "started",
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_mutation_tests`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the recordings of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteRunRecordingRepository(db).save({
        runId: `run-of-${id}`,
        headSha: "a".repeat(40),
        createdAt: CREATED_AT,
        state: "started",
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_recordings`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the screenshots of the purged runs, and keeps those that point at a mockup of a purged run", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteRunScreenshotsRepository(db).save({
        runId: `run-of-${id}`,
        headSha: "a".repeat(40),
        mockupRunId: "run-of-before",
        mockupApproved: true,
        createdAt: CREATED_AT,
        state: "started",
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT run_id, mockup_run_id FROM run_screenshots`),
    ).toEqual([["run-of-alive", "run-of-before"]]);
  });

  test("purges the claim checks of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqlitePrClaimCheckRepository(db).save(
        `run-of-${id}`,
        { outcome: "complete", examined: 0, claims: [] },
        CREATED_AT,
      );
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM pr_claim_checks`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the designs of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteRunDesignRepository(db).record({
        runId: `run-of-${id}`,
        summary: "Summary",
        approach: "Approach",
        files: [],
        openQuestions: [],
        costUsd: 0.5,
        activeMs: 1000,
        createdAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_designs`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the requirements of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      createSqliteRunRequirementsRepository(db).record({
        runId: `run-of-${id}`,
        summary: "Summary",
        acceptanceCriteria: ["Criterion"],
        constraints: [],
        outOfScope: [],
        openQuestions: [],
        costUsd: 0.5,
        activeMs: 1000,
        createdAt: CREATED_AT,
      });
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM run_requirements`)).toEqual([
      ["run-of-alive"],
    ]);
  });

  test("purges the requirements redos of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      for (const suffix of ["first", "redo"]) {
        createSqliteRunRepository(db).add({
          extensionRepository: null,
          extensionSha: null,
          id: `run-${suffix}-of-${id}`,
          workItemId: id,
          attempt: suffix === "first" ? 1 : 2,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: CREATED_AT,
        });
      }
      db.insert(requirementsRedos)
        .values({
          runId: `run-redo-of-${id}`,
          previousRunId: `run-first-of-${id}`,
          note: "Note",
          entry: null,
          createdAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM requirements_redos`)).toEqual([
      ["run-redo-of-alive"],
    ]);
  });

  test("purges the design redos of the purged runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      for (const suffix of ["first", "redo"]) {
        createSqliteRunRepository(db).add({
          extensionRepository: null,
          extensionSha: null,
          id: `run-${suffix}-of-${id}`,
          workItemId: id,
          attempt: suffix === "first" ? 1 : 2,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: CREATED_AT,
        });
      }
      db.insert(designRedos)
        .values({
          runId: `run-redo-of-${id}`,
          previousRunId: `run-first-of-${id}`,
          note: "Note",
          entry: null,
          createdAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM design_redos`)).toEqual([
      ["run-redo-of-alive"],
    ]);
  });

  // 依頼はタスクと実行の両方を指す。PR を作った実行と、依頼で始めた実行の2つを持つタスクに、依頼を足す。
  function addChangeRequestFor(id: string) {
    const runRepository = createSqliteRunRepository(db);
    for (const suffix of ["origin", "revision"]) {
      runRepository.add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-${suffix}-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
    }
    db.insert(changeRequests)
      .values({
        id: `request-of-${id}`,
        workItemId: id,
        originRunId: `run-origin-of-${id}`,
        requestedAt: CREATED_AT,
        runId: `run-revision-of-${id}`,
        withdrawnAt: null,
      })
      .run();
    db.insert(changeRequestEntries)
      .values({
        id: `entry-of-${id}`,
        changeRequestId: `request-of-${id}`,
        position: 0,
        kind: "screen",
        body: "Fix it",
      })
      .run();
  }

  // 依頼を、実行より先に消さないと、外部キーが実行の削除を止める。
  test("purges the change requests of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT id FROM change_requests`)).toEqual([
      ["request-of-alive"],
    ]);
  });

  test("purges the entries of the purged change requests and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT id FROM change_request_entries`)).toEqual([
      ["entry-of-alive"],
    ]);
  });

  // 受け取り記録は PR を作った実行を指すので、実行より先に消さないと、外部キーが実行の削除を止める。
  test("purges the ledger rows of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");
    for (const id of ["before", "alive"]) {
      db.insert(githubComments)
        .values({
          kind: "issue_comment",
          githubNodeId: `IC_${id}`,
          originRunId: `run-origin-of-${id}`,
          disposition: "ingested",
          seenAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT github_node_id FROM github_comments`)).toEqual([
      ["IC_alive"],
    ]);
  });

  // 再発防止の元の失敗はタスクを指すので、タスクより先に消さないと、外部キーがタスクの削除を止める。
  test("purges the improvement proposals of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      db.insert(improvementProposals)
        .values({
          workItemId: id,
          repository: "acme/web",
          failureKind: "checks_failed",
          failedCheck: "lint",
          createdAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT work_item_id FROM improvement_proposals`),
    ).toEqual([["alive"]]);
  });

  // 監査が見直す PR の記録はタスクを指すので、タスクより先に消さないと、外部キーがタスクの削除を止める。
  test("purges the audits of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      db.insert(audits)
        .values({
          workItemId: id,
          runId: `run-of-${id}`,
          mergeCommitSha: "a".repeat(40),
          createdAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT work_item_id FROM audits`)).toEqual([
      ["alive"],
    ]);
  });

  // 監査の指摘が案に当たった記録もタスクを指すので、タスクより先に消す。案そのものは、消えた監査のものでも残す。
  test("purges the sightings of the purged audits and keeps the others", () => {
    const repository = deletedAroundThreshold();
    db.insert(auditProposals)
      .values({
        title: "Show the diff",
        stage: "レビュー",
        treatment: "open",
        createdAt: CREATED_AT,
      })
      .run();
    for (const id of ["before", "alive"]) {
      db.insert(auditProposalSightings)
        .values({
          workItemId: id,
          findingIndex: 0,
          proposalNumber: 1,
          severity: "minor",
          fixTarget: "両方",
          createdAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT work_item_id FROM audit_proposal_sightings`),
    ).toEqual([["alive"]]);
  });

  // 案から足したタスクの結びも、タスクを指すので、タスクより先に消す。案そのものは残す。
  test("purges the links to the proposals of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    db.insert(auditProposals)
      .values({
        title: "Show the diff",
        stage: "レビュー",
        treatment: "open",
        createdAt: CREATED_AT,
      })
      .run();
    for (const id of ["before", "alive"]) {
      db.insert(auditProposalWorkItems)
        .values({ workItemId: id, proposalNumber: 1, createdAt: CREATED_AT })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT work_item_id FROM audit_proposal_work_items`),
    ).toEqual([["alive"]]);
  });

  test("keeps the proposals when the audits that raised them are purged", () => {
    const repository = deletedAroundThreshold();
    db.insert(auditProposals)
      .values({
        title: "Show the diff",
        stage: "レビュー",
        treatment: "open",
        createdAt: CREATED_AT,
      })
      .run();
    db.insert(auditProposalSightings)
      .values({
        workItemId: "before",
        findingIndex: 0,
        proposalNumber: 1,
        severity: "minor",
        fixTarget: "両方",
        createdAt: CREATED_AT,
      })
      .run();

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT number FROM audit_proposals`)).toEqual([[1]]);
  });

  // 原因のタスクを指す不具合のタスクが残っていると、外部キーが原因のタスクの削除を止める。指す先を外し、不具合のタスクは残す。
  test("clears the cause of a surviving item when the cause is purged", () => {
    const repository = deletedAroundThreshold();
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "before" });

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(repository.findById("bug")?.causedBy).toBeNull();
  });

  test("keeps the update time of a surviving item when its cause is purged", () => {
    const repository = deletedAroundThreshold();
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "before" });

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(repository.findById("bug")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("keeps the cause of an item whose cause is not purged", () => {
    const repository = deletedAroundThreshold();
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "alive" });

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(repository.findById("bug")?.causedBy).toBe("alive");
  });

  test("purges items that point at each other's causes in one pass", () => {
    const repository = deletedAroundThreshold();
    repository.add({ ...newItem("bug"), kind: "bug", causedBy: "before" });
    repository.markDeleted("bug", THRESHOLD);

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT id FROM work_items ORDER BY id`)).toEqual([
      ["after"],
      ["alive"],
    ]);
  });

  // Issue の記録は、タスクを指すので、指す先を外さないと、外部キーがタスクの削除を止める。行は、その Issue を二度と足さないために残す。
  test("keeps the Issue records of the purged items and clears what they point to", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      db.insert(githubIssues)
        .values({
          githubNodeId: `I_${id}`,
          repositoryFullName: "acme/blog",
          repositoryGithubId: "R_1",
          number: 1,
          url: "https://github.com/acme/blog/issues/1",
          disposition: "added",
          workItemId: id,
          decidedAt: CREATED_AT,
        })
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(
        sql`SELECT github_node_id, work_item_id FROM github_issues ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["I_alive", "alive"],
      ["I_before", null],
    ]);
  });

  // 指摘の出どころは、依頼の中身を指す。指摘を書いたレビューの実行を、依頼の側から指す。
  function addFindingFor(entryId: string, reviewRunId: string, index = 0) {
    db.run(
      sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title) VALUES (${entryId}, ${reviewRunId}, ${index}, 'abc', 'must', 'Title')`,
    );
  }

  // 指摘を渡した判断は、レビューの実行を指す。
  function addDecisionFor(runId: string) {
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${runId}, 'handed_off', 1, 0)`,
    );
  }

  test("purges the origins of the findings of the purged change requests and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");
    addFindingFor("entry-of-before", "run-origin-of-alive");
    addFindingFor("entry-of-alive", "run-origin-of-alive", 1);

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT entry_id FROM review_finding_handoffs`),
    ).toEqual([["entry-of-alive"]]);
  });

  test("purges the decisions of the purged review runs and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");
    addDecisionFor("run-origin-of-before");
    addDecisionFor("run-origin-of-alive");

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT run_id FROM review_handoffs`)).toEqual([
      ["run-origin-of-alive"],
    ]);
  });

  test("keeps the findings that a purged review wrote into another item and empties their run", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");
    addFindingFor("entry-of-alive", "run-origin-of-before");

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(
        sql`SELECT entry_id, review_run_id, title FROM review_finding_handoffs`,
      ),
    ).toEqual([["entry-of-alive", null, "Title"]]);
  });

  test("keeps the decision to review again after a fix and empties the purged fix run", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");
    addDecisionFor("run-origin-of-alive");
    db.run(
      sql`UPDATE review_handoffs SET fix_rereview_outcome = 'started', fix_rereview_run_id = 'run-origin-of-before', fix_rereview_decided_at = 0 WHERE run_id = 'run-origin-of-alive'`,
    );

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(
        sql`SELECT run_id, fix_rereview_outcome, fix_rereview_run_id FROM review_handoffs`,
      ),
    ).toEqual([["run-origin-of-alive", "started", null]]);
  });

  test("purges the images and the records of the missing images of the purged items", () => {
    const repository = deletedAroundThreshold();
    for (const id of ["before", "alive"]) {
      db.run(
        sql`INSERT INTO work_item_images (id, work_item_id, position, media_type, byte_size, created_at, data) VALUES (${`image-of-${id}`}, ${id}, 0, 'image/png', 1, 0, x'01')`,
      );
      db.run(
        sql`INSERT INTO work_item_image_failures (work_item_id, reason, count) VALUES (${id}, 'too_large', 1)`,
      );
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect([
      db.values(sql`SELECT id FROM work_item_images`),
      db.values(sql`SELECT work_item_id FROM work_item_image_failures`),
    ]).toEqual([[["image-of-alive"]], [["alive"]]]);
  });

  // 投稿の記録は、依頼と依頼の中身を指すので、それらより先に消さないと、外部キーが削除を止める。
  test("purges the post records of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addChangeRequestFor("before");
    addChangeRequestFor("alive");
    for (const id of ["before", "alive"]) {
      db.insert(githubPosts)
        .values([
          {
            id: `post-of-${id}`,
            changeRequestId: `request-of-${id}`,
            entryId: `entry-of-${id}`,
            state: "posted",
            reason: null,
            attempts: 1,
            updatedAt: CREATED_AT,
          },
          {
            id: `notice-of-${id}`,
            changeRequestId: `request-of-${id}`,
            entryId: null,
            state: "posted",
            reason: null,
            attempts: 1,
            updatedAt: CREATED_AT,
          },
        ])
        .run();
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(db.values(sql`SELECT id FROM github_posts ORDER BY id`)).toEqual([
      ["notice-of-alive"],
      ["post-of-alive"],
    ]);
  });

  test("schedules the cleanup of the runs of a purged item", () => {
    const { repository, cleanups } = withRun();
    repository.markDeleted("item-a", DELETED_AT);

    repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([
      {
        runId: "run-1",
        repository: "acme/web",
        branch: "feature/afk-1",
        removeRunFolder: true,
        dueAtMs: NOW_MS,
      },
    ]);
  });

  test("schedules the cleanup of a paused run of a purged item", () => {
    const { repository, runs, cleanups } = withRun();
    repository.setStatus("item-a", "todo", "running", change());
    repository.setStatus("item-a", "running", "paused", {
      ...change(),
      runId: "run-1",
      run: { result: "paused", pauseReason: "user", pausedAt: CHANGED_AT },
    });
    repository.markDeleted("item-a", DELETED_AT);

    repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

    expect([
      runs.findById("run-1"),
      cleanups.listDue(NOW_MS, 0).map((due) => due.runId),
    ]).toEqual([undefined, ["run-1"]]);
  });

  test("schedules no cleanup for the runs of a kept item", () => {
    const { repository, cleanups } = withRun();

    repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([]);
  });
});

describe("finished items", () => {
  // 確認待ちまで進めてから、確認待ちを元の状態として、終わった状態にする。PR の結果で終わるのは、確認待ちのタスクであるため。
  function addInReview(
    id: string,
    options: {
      productId?: string | null;
      kind?: NewWorkItem["kind"];
      source?: NewWorkItem["source"];
    } = {},
  ) {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({
      ...newItem(id),
      productId: options.productId ?? null,
      kind: options.kind ?? "feature",
      source: options.source ?? "ui",
    });
    repository.setStatus(id, "todo", "running", change());
    repository.setStatus(id, "running", "in_review", change());
  }

  function at(minute: number): Date {
    return new Date(Date.UTC(2026, 11, 4, 9, minute));
  }

  // 終わったタスクを足す。足した順に番号が 1 から振られる。
  function addFinished(
    id: string,
    finishedAt: Date,
    options: {
      status?: "done" | "canceled";
      productId?: string | null;
      kind?: NewWorkItem["kind"];
      source?: NewWorkItem["source"];
    } = {},
  ) {
    addInReview(id, options);
    createSqliteWorkItemRepository(db).finish(
      id,
      "in_review",
      options.status ?? "done",
      change(finishedAt),
    );
  }

  function finishedIds(
    query: {
      limit?: number;
      productId?: string;
      search?: string;
    } = {},
  ): string[] {
    return createSqliteWorkItemRepository(db)
      .listFinished({
        ...query,
        limit: query.limit ?? 50,
        productId: query.productId,
      })
      .map((item) => item.id);
  }

  test("lists only the items after the given position", () => {
    addFinished("old", at(1));
    addFinished("same-time-first", at(2));
    addFinished("same-time-second", at(2));
    addFinished("new", at(3));

    expect(
      createSqliteWorkItemRepository(db)
        .listFinished({
          limit: 50,
          productId: undefined,
          // `same-time-second` は3番である。同じ時刻では、番号の大きいものが先に並ぶ。
          after: { finishedAt: at(2), number: 3 },
        })
        .map((item) => item.id),
    ).toEqual(["same-time-first", "old"]);
  });

  function storedFinishedAt(id: string): unknown {
    return db.values(sql`SELECT finished_at FROM work_items WHERE id = ${id}`);
  }

  test.each(["done", "canceled"] as const)(
    "finishes an item in review with the finish time (%s)",
    (status) => {
      addInReview("item-a");

      createSqliteWorkItemRepository(db).finish(
        "item-a",
        "in_review",
        status,
        change(at(1)),
      );

      expect(
        createSqliteWorkItemRepository(db)
          .listFinished({ limit: 50, productId: undefined })
          .map((item) => [item.status, item.finishedAt]),
      ).toEqual([[status, at(1)]]);
    },
  );

  test("reads the finish time back with the item", () => {
    addFinished("item-a", at(1));

    expect(
      createSqliteWorkItemRepository(db).findById("item-a")?.finishedAt,
    ).toEqual(at(1));
  });

  test("returns true after finishing an item", () => {
    addInReview("item-a");

    expect(
      createSqliteWorkItemRepository(db).finish(
        "item-a",
        "in_review",
        "done",
        change(at(1)),
      ),
    ).toBe(true);
  });

  test.each(["todo", "running", "failed"] as const)(
    "does not finish an item in another status (%s)",
    (status) => {
      const repository = createSqliteWorkItemRepository(db);
      repository.add(newItem("item-a"));
      db.run(sql`UPDATE work_items SET status = ${status}`);

      repository.finish("item-a", "in_review", "done", change(at(1)));

      expect(repository.findById("item-a")?.status).toBe(status);
    },
  );

  test("returns false when the item is in another status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(
      repository.finish("item-a", "in_review", "done", change(at(1))),
    ).toBe(false);
  });

  test("clears the finish time when a canceled item goes back to todo", () => {
    addFinished("item-a", at(1), { status: "canceled" });

    createSqliteWorkItemRepository(db).setStatus(
      "item-a",
      "canceled",
      "todo",
      change(),
    );

    expect(storedFinishedAt("item-a")).toEqual([[null]]);
  });

  test("keeps the update time when finishing", () => {
    addFinished("item-a", at(1));

    expect(
      createSqliteWorkItemRepository(db).findById("item-a")?.updatedAt,
    ).toEqual(UPDATED_AT);
  });

  test("lists an unfinished item without a finish time", () => {
    createSqliteWorkItemRepository(db).add(newItem("item-a"));

    expect(
      createSqliteWorkItemRepository(db)
        .listUnfinished()
        .map((item) => item.finishedAt),
    ).toEqual([null]);
  });

  test.each(["done", "canceled"] as const)(
    "leaves a finished item out of the unfinished list (%s)",
    (status) => {
      addFinished("item-a", at(1), { status });
      createSqliteWorkItemRepository(db).add(newItem("item-b"));

      expect(listIds()).toEqual(["item-b"]);
    },
  );

  test.each(["todo", "running", "in_review", "failed"])(
    "leaves an unfinished item out of the finished list (%s)",
    (status) => {
      addFinished("finished", at(1));
      createSqliteWorkItemRepository(db).add(newItem("open"));
      db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'open'`);

      expect(finishedIds()).toEqual(["finished"]);
    },
  );

  test("lists the done and canceled items newest finished first", () => {
    addFinished("old", at(1));
    addFinished("new", at(3), { status: "canceled" });
    addFinished("middle", at(2));

    expect(finishedIds()).toEqual(["new", "middle", "old"]);
  });

  test("puts the larger number first for the same finish time", () => {
    addFinished("first", at(1));
    addFinished("second", at(1));

    expect(finishedIds()).toEqual(["second", "first"]);
  });

  test("returns no more items than the limit", () => {
    addFinished("old", at(1));
    addFinished("new", at(2));

    expect(finishedIds({ limit: 1 })).toEqual(["new"]);
  });

  test("lists only the items of the given product", () => {
    addProduct("p");
    addProduct("q");
    addFinished("in-p", at(1), { productId: "p" });
    addFinished("in-q", at(2), { productId: "q" });
    addFinished("undecided", at(3));

    expect(finishedIds({ productId: "p" })).toEqual(["in-p"]);
  });

  test("lists the reviews and the audits too", () => {
    addFinished("feature", at(1));
    addFinished("review", at(2), {
      kind: "review",
      source: "github_pull_request",
    });
    addFinished("audit", at(3), { kind: "investigation", source: "audit" });

    expect(finishedIds()).toEqual(["audit", "review", "feature"]);
  });

  // 足した順に番号が振られるので、`first` は 1、`second` は 2 になる。
  function addTitled(...titles: readonly string[]) {
    titles.forEach((title, index) => {
      addFinished(title, at(index + 1));
    });
  }

  test.each([
    ["a word of the title in another case", "CSV", ["Add csv export"]],
    ["every word, in any order", "export add", ["Add csv export"]],
    ["a percent sign as a character", "%", ["100% done"]],
    ["an underscore as a character", "_", ["snake_case"]],
    ["a full-width word", "ＡＰＩ", ["ＡＰＩ の鍵"]],
    ["nothing for a word no title has", "pdf", []],
  ])("searches for %s", (_case, search, expected) => {
    addTitled("Add csv export", "100% done", "snake_case", "ＡＰＩ の鍵");

    expect(finishedIds({ search })).toEqual(expected);
  });

  test.each(["3", "#3", "＃３"])(
    "searches by the number written as %s",
    (search) => {
      addTitled("one", "two", "three");

      expect(finishedIds({ search })).toEqual(["three"]);
    },
  );

  test("puts the item with exactly that number first, before newer ones", () => {
    addTitled(...Array.from({ length: 10 }, (_, index) => `item-${index + 1}`));

    expect(finishedIds({ search: "#1", limit: 2 })).toEqual([
      "item-1",
      "item-10",
    ]);
  });

  test("lists every finished item for a blank search", () => {
    addTitled("one", "two");

    expect(finishedIds({ search: "  " })).toEqual(["two", "one"]);
  });

  test("leaves the items of a deleted product out of that product", () => {
    addProduct("p");
    addFinished("in-p", at(1), { productId: "p" });
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("p", DELETED_AT);

    expect(finishedIds({ productId: "p" })).toEqual([]);
  });

  test("leaves a deleted item out of the finished list", () => {
    addFinished("deleted", at(1));
    addFinished("alive", at(2));
    createSqliteWorkItemRepository(db).markDeleted("deleted", DELETED_AT);

    expect(finishedIds()).toEqual(["alive"]);
  });

  test("lists a finished item as a summary", () => {
    addProduct("p");
    addFinished("item-a", at(1), { productId: "p", status: "canceled" });

    expect(
      createSqliteWorkItemRepository(db).listFinished({
        limit: 50,
        productId: undefined,
      }),
    ).toEqual([
      {
        id: "item-a",
        number: 1,
        title: "Title of item-a",
        kind: "feature",
        position: 0,
        source: "ui",
        status: "canceled",
        createdAt: CREATED_AT,
        startAfter: null,
        effectiveProductId: "p",
        repository: null,
        finishedAt: at(1),
      },
    ]);
  });

  test("rejects a stored finished row with an unknown kind", () => {
    addFinished("item-a", at(1));
    db.run(sql`UPDATE work_items SET kind = 'epic'`);

    expect(() =>
      createSqliteWorkItemRepository(db).listFinished({
        limit: 50,
        productId: undefined,
      }),
    ).toThrow("Invalid work item row item-a: kind invalid_value");
  });

  test("counts the finished items of each effective product", () => {
    addProduct("p");
    addProduct("gone");
    addFinished("p-1", at(1), { productId: "p" });
    addFinished("p-2", at(2), { productId: "p", status: "canceled" });
    addFinished("gone-1", at(3), { productId: "gone" });
    addFinished("undecided", at(4));
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("gone", DELETED_AT);

    expect(createSqliteWorkItemRepository(db).countFinished()).toEqual(
      new Map<string | null, number>([
        [null, 2],
        ["p", 2],
      ]),
    );
  });

  test("leaves the unfinished and deleted items out of the count", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("open"));
    addFinished("deleted", at(1));
    repository.markDeleted("deleted", DELETED_AT);

    expect(repository.countFinished().size).toBe(0);
  });
});

describe("status changes", () => {
  test("records the change with the status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.setStatus("item-a", "todo", "running", change());

    expect(statusChanges()).toEqual([
      {
        id: 1,
        workItemId: "item-a",
        fromStatus: "todo",
        toStatus: "running",
        changedAt: CHANGED_AT,
        entry: null,
        runId: null,
        reason: "start",
        actor: "factory",
      },
    ]);
  });

  test("records nothing when the status was different", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    repository.setStatus("item-a", "running", "in_review", change());

    expect(statusChanges()).toEqual([]);
  });

  test("records the finish", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.setStatus("item-a", "todo", "running", change());
    repository.setStatus("item-a", "running", "in_review", change());

    repository.finish("item-a", "in_review", "done", {
      at: CHANGED_AT,
      actor: "factory",
      reason: "pr_merged",
      runId: null,
    });

    expect(statusChanges().at(-1)).toMatchObject({
      fromStatus: "in_review",
      toStatus: "done",
      reason: "pr_merged",
    });
  });

  test("finishes from the given status only", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(repository.finish("item-a", "running", "canceled", change())).toBe(
      false,
    );
  });

  test("keeps the run of the change", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: "item-a",
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });

    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
    });

    expect(statusChanges()[0]?.runId).toBe("run-1");
  });

  test("writes the run changes in the same transaction", () => {
    const repository = createSqliteWorkItemRepository(db);
    const runs = createSqliteRunRepository(db);
    repository.add(newItem("item-a"));
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: "item-a",
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });

    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
      run: { phase: "implementing" },
    });

    expect(runs.findById("run-1")?.phase).toBe("implementing");
  });

  test("moves the status with run changes that change nothing", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: "item-a",
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });

    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
      run: {},
    });

    expect(repository.findById("item-a")?.status).toBe("running");
  });

  test("leaves the run alone when the status was different", () => {
    const repository = createSqliteWorkItemRepository(db);
    const runs = createSqliteRunRepository(db);
    repository.add(newItem("item-a"));
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: "item-a",
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });

    repository.setStatus("item-a", "running", "failed", {
      ...change(),
      runId: "run-1",
      run: { phase: "implementing" },
    });

    expect(runs.findById("run-1")?.phase).toBe("preparing");
  });

  test("removes the changes of a purged item", () => {
    // 履歴が実行を指すので、履歴を先に消さないと、実行の削除が外部キーで止まる。
    const { repository } = withRun();
    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
    });
    repository.markDeleted("item-a", DELETED_AT);

    repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

    expect(statusChanges()).toEqual([]);
  });

  // 状態と一緒に足す、片付けの予定。
  const PLANNED = {
    runId: "run-1",
    repository: "acme/web",
    branch: "feature/afk-1",
    removeRunFolder: false,
    dueAtMs: NOW_MS,
  };

  test("schedules a cleanup with the status", () => {
    const { repository, cleanups } = withRun();

    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
      cleanup: { kind: "schedule", cleanup: PLANNED },
    });

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([PLANNED]);
  });

  test("schedules no cleanup when the status was different", () => {
    const { repository, cleanups } = withRun();

    repository.setStatus("item-a", "running", "paused", {
      ...change(),
      runId: "run-1",
      cleanup: { kind: "schedule", cleanup: PLANNED },
    });

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([]);
  });

  test.each([
    [
      "setStatus",
      (repository: WorkItemRepository, at: StatusChange) =>
        repository.setStatus("item-a", "todo", "running", at),
    ],
    [
      "finish",
      (repository: WorkItemRepository, at: StatusChange) =>
        repository.finish("item-a", "todo", "canceled", at),
    ],
  ])("forgets the cleanup with the status (%s)", (_case, move) => {
    const { repository, cleanups } = withRun();
    cleanups.schedule(PLANNED);

    move(repository, {
      ...change(),
      runId: "run-1",
      cleanup: { kind: "forget", runId: "run-1" },
    });

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([]);
  });

  test.each([
    [
      "setStatus",
      (repository: WorkItemRepository, at: StatusChange) =>
        repository.setStatus("item-a", "todo", "running", at),
    ],
    [
      "finish",
      (repository: WorkItemRepository, at: StatusChange) =>
        repository.finish("item-a", "todo", "canceled", at),
    ],
  ])(
    "changes nothing when the cleanup to forget is gone (%s)",
    (_case, move) => {
      const { repository } = withRun();

      expect(
        move(repository, {
          ...change(),
          runId: "run-1",
          cleanup: { kind: "forget", runId: "run-1" },
        }),
      ).toBe(false);
    },
  );

  test("keeps the status and the history when the cleanup to forget is gone", () => {
    const { repository } = withRun();

    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
      cleanup: { kind: "forget", runId: "run-1" },
    });

    expect([repository.findById("item-a")?.status, statusChanges()]).toEqual([
      "todo",
      [],
    ]);
  });

  test("keeps the cleanup when the status to forget it with was different", () => {
    const { repository, cleanups } = withRun();
    cleanups.schedule(PLANNED);

    repository.setStatus("item-a", "running", "paused", {
      ...change(),
      runId: "run-1",
      cleanup: { kind: "forget", runId: "run-1" },
    });

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([PLANNED]);
  });

  test("forgets the cleanup of the run the change names, not the run of the history", () => {
    const { repository, cleanups } = withRun();
    cleanups.schedule(PLANNED);

    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: null,
      cleanup: { kind: "forget", runId: "run-1" },
    });

    expect(cleanups.listDue(NOW_MS, 0)).toEqual([]);
  });

  test("changes nothing when the run to forget has no cleanup even if the run of the history has one", () => {
    const { repository, cleanups } = withRun();
    cleanups.schedule(PLANNED);

    expect(
      repository.setStatus("item-a", "todo", "running", {
        ...change(),
        runId: "run-1",
        cleanup: { kind: "forget", runId: "run-2" },
      }),
    ).toBe(false);
  });
});

describe("the transition table at a status write", () => {
  test("throws when setStatus is given a pair the table lacks", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(() =>
      repository.setStatus("item-a", "todo", "in_review", change()),
    ).toThrow("todo to in_review");
  });

  test("keeps the status when setStatus throws", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    expect(() =>
      repository.setStatus("item-a", "todo", "in_review", change()),
    ).toThrow();

    expect(repository.findById("item-a")?.status).toBe("todo");
  });

  test("writes no history when setStatus throws", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    expect(() =>
      repository.setStatus("item-a", "todo", "in_review", change()),
    ).toThrow();

    expect(statusChanges()).toEqual([]);
  });

  // 確認待ち(調査の結果)のタスクを作る。確認待ちからは、中止へ移れない。
  function addReported() {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.setStatus("item-a", "todo", "running", change());
    repository.setStatus("item-a", "running", "reported", change());
    return repository;
  }

  test("throws when finish is given a pair the table lacks", () => {
    const repository = addReported();

    expect(() =>
      repository.finish("item-a", "reported", "canceled", change()),
    ).toThrow("reported to canceled");
  });

  test("keeps the status when finish throws", () => {
    const repository = addReported();
    expect(() =>
      repository.finish("item-a", "reported", "canceled", change()),
    ).toThrow();

    expect(repository.findById("item-a")?.status).toBe("reported");
  });

  test("throws for a pair the table lacks even when the status differs from the one given", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.setStatus("item-a", "todo", "running", change());

    expect(() =>
      repository.setStatus("item-a", "todo", "in_review", change()),
    ).toThrow("todo to in_review");
  });

  test("throws from finish for a pair the table lacks even when the status differs from the one given", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    expect(() =>
      repository.finish("item-a", "reported", "canceled", change()),
    ).toThrow("reported to canceled");
  });

  // ほかの保存先は、`setStatus` と `finish` を通らずに、直に呼ぶ。
  test("throws when recordStatusChange is given a pair the table lacks", () => {
    createSqliteWorkItemRepository(db).add(newItem("item-a"));

    expect(() =>
      db.transaction((tx) => {
        recordStatusChange(tx, "item-a", "todo", "in_review", change());
      }),
    ).toThrow("todo to in_review");
  });

  test("writes a history row for paused to paused without changing the status", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.setStatus("item-a", "todo", "running", change());
    repository.setStatus("item-a", "running", "paused", change());

    repository.setStatus("item-a", "paused", "paused", {
      ...change(),
      reason: "push_approved",
    });

    expect(statusChanges().at(-1)).toMatchObject({
      fromStatus: "paused",
      toStatus: "paused",
      reason: "push_approved",
    });
  });
});

describe("countUnfinishedBySource", () => {
  function setUp() {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("mcp-todo"), source: "mcp" });
    repository.add({
      ...newItem("mcp-hold"),
      source: "mcp",
      status: "on_hold",
    });
    repository.add({
      ...newItem("mcp-failed"),
      source: "mcp",
      status: "failed",
    });
    repository.add({ ...newItem("mcp-done"), source: "mcp", status: "done" });
    repository.add({
      ...newItem("mcp-canceled"),
      source: "mcp",
      status: "canceled",
    });
    repository.add({ ...newItem("mcp-deleted"), source: "mcp" });
    repository.markDeleted("mcp-deleted", DELETED_AT);
    repository.add({ ...newItem("ui-todo"), source: "ui" });
    return repository;
  }

  test("counts the unfinished items of the source, failed ones included", () => {
    expect(setUp().countUnfinishedBySource("mcp")).toBe(3);
  });

  test("leaves the items of the other source out", () => {
    expect(setUp().countUnfinishedBySource("ui")).toBe(1);
  });

  test("counts an item that waits for input as unfinished", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({
      ...newItem("issue-waiting"),
      source: "github_issue",
      status: "awaiting_input",
    });

    expect(repository.countUnfinishedBySource("github_issue")).toBe(1);
  });

  test("returns 0 for an empty table", () => {
    expect(
      createSqliteWorkItemRepository(db).countUnfinishedBySource("mcp"),
    ).toBe(0);
  });
});

describe("findIdByNumber", () => {
  test("returns the id of the item with the number", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("a"));
    repository.add(newItem("b"));

    expect(repository.findIdByNumber(2)).toBe("b");
  });

  test("returns undefined for a deleted item, so that a number cannot bring it back", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("a"));
    repository.markDeleted("a", DELETED_AT);

    expect(repository.findIdByNumber(1)).toBeUndefined();
  });

  test("returns undefined for a number that no item has", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("a"));

    expect(repository.findIdByNumber(9)).toBeUndefined();
  });
});

describe("startRevision", () => {
  const PR_URL = "https://github.com/acme/web/pull/7";
  const START = "a".repeat(40);

  // PR を作った実行 run-1 と、並んでいる依頼 request-1 を持つ、確認待ちのタスク。
  function inReviewWithRequest() {
    const { repository, runs, cleanups } = withRun();
    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
    });
    repository.setStatus("item-a", "running", "in_review", {
      ...change(),
      reason: "pr_created",
      runId: "run-1",
      run: {
        result: "succeeded",
        startSha: START,
        prNumber: 7,
        prUrl: PR_URL,
        defaultBranch: "main",
      },
    });
    db.insert(changeRequests)
      .values({
        id: "request-1",
        workItemId: "item-a",
        originRunId: "run-1",
        requestedAt: CHANGED_AT,
        runId: null,
        withdrawnAt: null,
      })
      .run();
    return { repository, runs, cleanups };
  }

  const REVISION = {
    id: "run-2",
    workItemId: "item-a",
    attempt: 2,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: CHANGED_AT,
    originRunId: "run-1",
    continuesRunId: null,
    startSha: START,
    prNumber: 7,
    prUrl: PR_URL,
    defaultBranch: "main",
    extensionRepository: null,
    extensionSha: null,
  } as const;

  const REQUESTED: StatusChange = {
    at: CHANGED_AT,
    actor: "human",
    reason: "change_requested",
    runId: "run-2",
  };

  function start(repository: WorkItemRepository, requestId = "request-1") {
    return repository.startRevision({
      requestId,
      run: REVISION,
      change: REQUESTED,
    });
  }

  test("starts the revision run of a queued request", () => {
    const { repository } = inReviewWithRequest();

    expect(start(repository)).toBe(true);
  });

  test("puts the work item in progress", () => {
    const { repository } = inReviewWithRequest();

    start(repository);

    expect(repository.findById("item-a")?.status).toBe("running");
  });

  test("adds the run with the values copied from the run that created the PR", () => {
    const { repository, runs } = inReviewWithRequest();

    start(repository);

    expect(runs.findById("run-2")).toMatchObject({
      attempt: 2,
      branch: "feature/afk-1",
      startSha: START,
      prNumber: 7,
      prUrl: PR_URL,
      defaultBranch: "main",
      originRunId: "run-1",
      baseSha: null,
      phase: "preparing",
      result: "running",
      sessionId: null,
      fixCount: 0,
    });
  });

  test("adds the run with the run whose worktree the PR was made on", () => {
    const { repository, runs } = inReviewWithRequest();

    repository.startRevision({
      requestId: "request-1",
      run: { ...REVISION, continuesRunId: "run-1" },
      change: REQUESTED,
    });

    expect(runs.findById("run-2")?.continuesRunId).toBe("run-1");
  });

  test("adds the run with the extension repository and its commit", () => {
    const { repository, runs } = inReviewWithRequest();

    repository.startRevision({
      requestId: "request-1",
      run: {
        ...REVISION,
        extensionRepository: "acme/kit",
        extensionSha: "e".repeat(40),
      },
      change: REQUESTED,
    });

    expect(runs.findById("run-2")).toMatchObject({
      extensionRepository: "acme/kit",
      extensionSha: "e".repeat(40),
    });
  });

  test("points the request at the run", () => {
    const { repository } = inReviewWithRequest();

    start(repository);

    expect(db.values(sql`SELECT run_id FROM change_requests`)).toEqual([
      ["run-2"],
    ]);
  });

  test("records the move to in progress with the run", () => {
    const { repository } = inReviewWithRequest();

    start(repository);

    expect(statusChanges().at(-1)).toMatchObject({
      fromStatus: "in_review",
      toStatus: "running",
      reason: "change_requested",
      actor: "human",
      runId: "run-2",
    });
  });

  test("starts nothing for a request that was withdrawn", () => {
    const { repository, runs } = inReviewWithRequest();
    db.update(changeRequests).set({ withdrawnAt: CHANGED_AT }).run();

    expect([start(repository), runs.findById("run-2")]).toEqual([
      false,
      undefined,
    ]);
  });

  test("starts nothing for a request that already started a run", () => {
    const { repository, runs } = inReviewWithRequest();
    db.update(changeRequests).set({ runId: "run-1" }).run();

    expect([start(repository), runs.findById("run-2")]).toEqual([
      false,
      undefined,
    ]);
  });

  test("starts nothing for a request of another work item", () => {
    const { repository } = inReviewWithRequest();
    repository.add(newItem("item-b"));
    db.update(changeRequests).set({ workItemId: "item-b" }).run();

    expect(start(repository)).toBe(false);
  });

  test("starts nothing for an unknown request", () => {
    const { repository } = inReviewWithRequest();

    expect(start(repository, "missing")).toBe(false);
  });

  test("starts nothing and leaves the request queued when the work item is not in review", () => {
    const { repository } = inReviewWithRequest();
    repository.finish("item-a", "in_review", "done", change());

    const started = start(repository);

    expect([
      started,
      db.values(sql`SELECT run_id FROM change_requests`),
      db.values(sql`SELECT count(*) FROM runs`),
    ]).toEqual([false, [[null]], [[1]]]);
  });

  test("leaves no history row for a refused start", () => {
    const { repository } = inReviewWithRequest();
    const before = statusChanges().length;
    db.update(changeRequests).set({ withdrawnAt: CHANGED_AT }).run();

    start(repository);

    expect(statusChanges()).toHaveLength(before);
  });

  test("purges a work item with a revision run and schedules its cleanup after the run that created the PR", () => {
    const { repository, cleanups } = inReviewWithRequest();
    start(repository);
    repository.markDeleted("item-a", DELETED_AT);

    repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

    expect(
      cleanups.listDue(NOW_MS + 1, 0).map((due) => [due.runId, due.dueAtMs]),
    ).toEqual([
      ["run-1", NOW_MS],
      ["run-2", NOW_MS + 1],
    ]);
  });
});

describe("purging a work item with runs that continue on an earlier worktree", () => {
  test("schedules the cleanup after the run that owns the worktree", () => {
    const { repository, runs, cleanups } = withRun();
    for (const [id, attempt] of [
      ["run-2", 2],
      ["run-3", 3],
    ] as const) {
      runs.add({
        extensionRepository: null,
        extensionSha: null,
        id,
        workItemId: "item-a",
        attempt,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CHANGED_AT,
      });
    }
    runs.update("run-2", { continuesRunId: "run-1" });
    runs.update("run-3", { originRunId: "run-2", continuesRunId: "run-1" });
    repository.markDeleted("item-a", DELETED_AT);

    repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

    expect(
      cleanups.listDue(NOW_MS + 1, 0).map((due) => [due.runId, due.dueAtMs]),
    ).toEqual([
      ["run-1", NOW_MS],
      ["run-2", NOW_MS + 1],
      ["run-3", NOW_MS + 1],
    ]);
  });
});

describe("the end of a pull request while a revision run is going", () => {
  const PR_URL = "https://github.com/acme/web/pull/7";
  const START = "a".repeat(40);

  // PR を作った実行 run-1 を持つ、確認待ちのタスク。
  function inReview() {
    const { repository, runs } = withRun();
    repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
    });
    repository.setStatus("item-a", "running", "in_review", {
      ...change(),
      reason: "pr_created",
      runId: "run-1",
      run: {
        result: "succeeded",
        startSha: START,
        prNumber: 7,
        prUrl: PR_URL,
        defaultBranch: "main",
      },
    });
    return { repository, runs };
  }

  function queueRequest(id: string, workItemId = "item-a") {
    db.insert(changeRequests)
      .values({
        id,
        workItemId,
        originRunId: "run-1",
        requestedAt: CHANGED_AT,
        runId: null,
        withdrawnAt: null,
      })
      .run();
  }

  // 依頼 request-1 で、修正の実行 run-2 を始める。
  function startRevision(repository: WorkItemRepository) {
    queueRequest("request-1");
    return repository.startRevision({
      requestId: "request-1",
      run: {
        extensionRepository: null,
        extensionSha: null,
        id: "run-2",
        workItemId: "item-a",
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CHANGED_AT,
        originRunId: "run-1",
        continuesRunId: null,
        startSha: START,
        prNumber: 7,
        prUrl: PR_URL,
        defaultBranch: "main",
      },
      change: {
        at: CHANGED_AT,
        actor: "human",
        reason: "change_requested",
        runId: "run-2",
      },
    });
  }

  const MERGED_AT = new Date("2026-12-05T09:00:00.000Z");
  const MERGED: StatusChange = {
    at: MERGED_AT,
    actor: "factory",
    reason: "pr_merged",
    runId: "run-1",
    run: { humanCommitCount: 2 },
    otherRun: {
      id: "run-2",
      changes: { result: "canceled", finishedAt: MERGED_AT },
    },
    withdrawRequests: true,
  };

  test("finishes a running item, counts the commits on the run that made the pull request and cancels the revision run in one change", () => {
    const { repository, runs } = inReview();
    startRevision(repository);

    const finished = repository.finish("item-a", "running", "done", MERGED);

    expect([
      finished,
      repository.findById("item-a")?.status,
      runs.findById("run-1")?.humanCommitCount,
      runs.findById("run-2")?.result,
      runs.findById("run-2")?.finishedAt,
    ]).toEqual([true, "done", 2, "canceled", MERGED_AT]);
  });

  test("writes the merge commit on the run that made the pull request", () => {
    const { repository } = inReview();

    repository.finish("item-a", "in_review", "done", {
      at: MERGED_AT,
      actor: "factory",
      reason: "pr_merged",
      runId: "run-1",
      run: { mergeCommitSha: "e".repeat(40) },
    });

    expect(
      db
        .select({ sha: runsTable.mergeCommitSha })
        .from(runsTable)
        .where(eq(runsTable.id, "run-1"))
        .get()?.sha,
    ).toBe("e".repeat(40));
  });

  test("finishes a paused item", () => {
    const { repository, runs } = inReview();
    startRevision(repository);
    repository.setStatus("item-a", "running", "paused", {
      ...change(),
      runId: "run-2",
      run: { result: "paused" },
    });

    repository.finish("item-a", "paused", "canceled", {
      ...MERGED,
      reason: "pr_closed",
    });

    expect([
      repository.findById("item-a")?.status,
      runs.findById("run-2")?.result,
    ]).toEqual(["canceled", "canceled"]);
  });

  test("records the finish against the run that made the pull request", () => {
    const { repository } = inReview();
    startRevision(repository);

    repository.finish("item-a", "running", "done", MERGED);

    expect(statusChanges().at(-1)).toMatchObject({
      fromStatus: "running",
      toStatus: "done",
      reason: "pr_merged",
      runId: "run-1",
    });
  });

  test("leaves the revision run alone when the item had already moved", () => {
    const { repository, runs } = inReview();
    startRevision(repository);

    const finished = repository.finish("item-a", "paused", "done", MERGED);

    expect([finished, runs.findById("run-2")?.result]).toEqual([
      false,
      "running",
    ]);
  });

  test("writes nothing to another run when the change has no columns for it", () => {
    const { repository } = inReview();
    startRevision(repository);

    repository.finish("item-a", "running", "done", {
      ...MERGED,
      otherRun: { id: "run-2", changes: {} },
    });

    expect(repository.findById("item-a")?.status).toBe("done");
  });

  test("withdraws the queued request in the same change", () => {
    const { repository } = inReview();
    queueRequest("request-1");

    repository.finish("item-a", "in_review", "canceled", {
      at: MERGED_AT,
      actor: "factory",
      reason: "pr_closed",
      runId: "run-1",
      withdrawRequests: true,
    });

    expect(
      db.values(sql`SELECT run_id, withdrawn_at FROM change_requests`),
    ).toEqual([[null, MERGED_AT.getTime()]]);
  });

  test("leaves a request alone that already started a run", () => {
    const { repository } = inReview();
    startRevision(repository);

    repository.finish("item-a", "running", "done", MERGED);

    expect(db.values(sql`SELECT withdrawn_at FROM change_requests`)).toEqual([
      [null],
    ]);
  });

  test("leaves the queued request when the change does not ask to withdraw", () => {
    const { repository } = inReview();
    queueRequest("request-1");

    repository.finish("item-a", "in_review", "done", {
      at: MERGED_AT,
      actor: "factory",
      reason: "pr_merged",
      runId: "run-1",
    });

    expect(db.values(sql`SELECT withdrawn_at FROM change_requests`)).toEqual([
      [null],
    ]);
  });

  test("withdraws the queued request of an item that is retried", () => {
    const { repository } = inReview();
    repository.finish("item-a", "in_review", "canceled", {
      at: MERGED_AT,
      actor: "factory",
      reason: "pr_closed",
      runId: "run-1",
    });
    queueRequest("request-1");

    repository.setStatus("item-a", "canceled", "todo", {
      at: MERGED_AT,
      actor: "human",
      reason: "retry",
      runId: null,
      withdrawRequests: true,
    });

    expect(db.values(sql`SELECT withdrawn_at FROM change_requests`)).toEqual([
      [MERGED_AT.getTime()],
    ]);
  });

  test("withdraws only the requests of the item that moved", () => {
    const { repository } = inReview();
    repository.add(newItem("item-b"));
    queueRequest("request-1");
    queueRequest("request-b", "item-b");

    repository.finish("item-a", "in_review", "done", {
      at: MERGED_AT,
      actor: "factory",
      reason: "pr_merged",
      runId: "run-1",
      withdrawRequests: true,
    });

    expect(
      db.values(sql`SELECT id, withdrawn_at FROM change_requests ORDER BY id`),
    ).toEqual([
      ["request-1", MERGED_AT.getTime()],
      ["request-b", null],
    ]);
  });

  test("returns a paused revision run to review in one change", () => {
    const { repository, runs } = inReview();
    startRevision(repository);
    repository.setStatus("item-a", "running", "paused", {
      ...change(),
      runId: "run-2",
      run: { result: "paused" },
    });

    const returned = repository.setStatus("item-a", "paused", "in_review", {
      at: MERGED_AT,
      actor: "human",
      reason: "cancel",
      runId: "run-2",
      run: { result: "canceled", finishedAt: MERGED_AT },
    });

    expect([
      returned,
      repository.findById("item-a")?.status,
      runs.findById("run-2")?.result,
    ]).toEqual([true, "in_review", "canceled"]);
  });
});

describe("countOpenPullRequests", () => {
  const START = "a".repeat(40);

  // タスク `id` に、PR を作った実行と、修正の実行を足す。
  function addRevising(
    id: string,
    status: "running" | "paused",
    revision: "running" | "paused" | "canceled",
  ) {
    const repository = createSqliteWorkItemRepository(db);
    const runs = createSqliteRunRepository(db);
    repository.add({ ...newItem(id), status });
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: `${id}-origin`,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });
    runs.update(`${id}-origin`, { result: "succeeded", startSha: START });
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: `${id}-revision`,
      workItemId: id,
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CHANGED_AT,
    });
    runs.update(`${id}-revision`, {
      originRunId: `${id}-origin`,
      result: revision,
    });
  }

  test("counts the items in review", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("a"), status: "in_review" });
    repository.add({ ...newItem("b"), status: "in_review" });

    expect(repository.countOpenPullRequests()).toBe(2);
  });

  test.each(["running", "paused"] as const)(
    "counts an item that is %s with a revision run going",
    (status) => {
      addRevising("a", status, status);

      expect(createSqliteWorkItemRepository(db).countOpenPullRequests()).toBe(
        1,
      );
    },
  );

  test("does not count a running item whose run creates the pull request", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({ ...newItem("a"), status: "running" });
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-a",
      workItemId: "a",
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });

    expect(repository.countOpenPullRequests()).toBe(0);
  });

  test("does not count a running item whose revision run has ended", () => {
    addRevising("a", "running", "canceled");

    expect(createSqliteWorkItemRepository(db).countOpenPullRequests()).toBe(0);
  });

  test("counts an item once even when it has several revision runs", () => {
    addRevising("a", "running", "running");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "a-revision-2",
      workItemId: "a",
      attempt: 3,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: UPDATED_AT,
    });
    createSqliteRunRepository(db).update("a-revision-2", {
      originRunId: "a-origin",
    });

    expect(createSqliteWorkItemRepository(db).countOpenPullRequests()).toBe(1);
  });

  test("does not count the items that are todo, done, failed or deleted", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("todo"));
    repository.add({ ...newItem("done"), status: "done" });
    repository.add({ ...newItem("failed"), status: "failed" });
    repository.add({ ...newItem("gone"), status: "in_review" });
    repository.markDeleted("gone", DELETED_AT);

    expect(repository.countOpenPullRequests()).toBe(0);
  });

  test("does not count a deleted item with a revision run going", () => {
    addRevising("a", "running", "running");
    createSqliteWorkItemRepository(db).markDeleted("a", DELETED_AT);

    expect(createSqliteWorkItemRepository(db).countOpenPullRequests()).toBe(0);
  });
});

describe("the stops that wait for input", () => {
  const FACTS = {
    failedCheck: "test",
    fixCount: 2,
    fixLimit: 2,
    activeMs: 1000,
    costUsd: 0.5,
    budgetUsd: 10,
    budgetLow: false,
    fixNotStarted: false,
    headSha: "a".repeat(40),
    changes: null,
    uncommitted: null,
    reviewFlags: null,
  } as const;

  const REQUEST = {
    id: "input-1",
    workItemId: "item-a",
    runId: "run-1",
    failureKind: "checks_failed",
    facts: FACTS,
    agentMessage: "Which one?",
    agentMessageTruncated: false,
    askedAt: CHANGED_AT,
  } as const;

  const PARK: StatusChange = {
    at: CHANGED_AT,
    actor: "factory",
    reason: "checks_failed",
    runId: "run-1",
    run: {
      result: "failed",
      failureKind: "checks_failed",
      finishedAt: CHANGED_AT,
    },
  };

  const CONTINUATION = {
    id: "run-2",
    workItemId: "item-a",
    attempt: 2,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: CHANGED_AT,
    continuesRunId: "run-1",
    startSha: "b".repeat(40),
    defaultBranch: "main",
    extensionRepository: null,
    extensionSha: null,
  } as const;

  const CONTINUE: StatusChange = {
    at: CHANGED_AT,
    actor: "human",
    reason: "input_given",
    runId: "run-2",
  };

  // 進行中のタスク item-a と、その実行 run-1。
  function running() {
    const world = withRun();
    world.repository.setStatus("item-a", "todo", "running", {
      ...change(),
      runId: "run-1",
    });
    return {
      ...world,
      inputs: createSqliteInputRequestRepository(db),
    };
  }

  // 止まって入力待ちになったタスク。
  function parked() {
    const world = running();
    world.repository.parkForInput({ request: REQUEST, change: PARK });
    return world;
  }

  // 人が答えて、続きの実行を始められるタスク。
  function answered() {
    const world = parked();
    world.inputs.answer("input-1", "Use the second.", CHANGED_AT, "screen");
    return world;
  }

  function requestRows() {
    return db.select().from(inputRequests).all();
  }

  describe("parkForInput", () => {
    test("tells that it wrote", () => {
      const { repository } = running();

      expect(repository.parkForInput({ request: REQUEST, change: PARK })).toBe(
        true,
      );
    });

    test("moves the item from running to waiting for input", () => {
      const { repository } = parked();

      expect(repository.findById("item-a")?.status).toBe("awaiting_input");
    });

    test("writes the changes of the run that stopped", () => {
      const { runs: runRepository } = parked();

      expect(runRepository.findById("run-1")).toEqual(
        expect.objectContaining({
          result: "failed",
          failureKind: "checks_failed",
          finishedAt: CHANGED_AT,
        }),
      );
    });

    test("adds the stop with the facts and the last message", () => {
      const { inputs } = parked();

      expect(inputs.findOpen("item-a")).toEqual(
        expect.objectContaining({
          id: "input-1",
          runId: "run-1",
          failureKind: "checks_failed",
          facts: FACTS,
          agentMessage: "Which one?",
          askedAt: CHANGED_AT,
          answeredAt: null,
        }),
      );
    });

    test("adds a row to the history with the failure kind as the reason", () => {
      parked();

      expect(statusChanges().at(-1)).toMatchObject({
        fromStatus: "running",
        toStatus: "awaiting_input",
        reason: "checks_failed",
        runId: "run-1",
        actor: "factory",
      });
    });

    test("writes nothing when the item is not running", () => {
      const { repository, runs: runRepository } = withRun();

      const written = repository.parkForInput({
        request: REQUEST,
        change: PARK,
      });

      expect([
        written,
        repository.findById("item-a")?.status,
        runRepository.findById("run-1")?.result,
        requestRows(),
        statusChanges(),
      ]).toEqual([false, "todo", "running", [], []]);
    });

    test("writes nothing at all when an open stop of the item is left", () => {
      const { repository, runs: runRepository } = running();
      runRepository.add({
        extensionRepository: null,
        extensionSha: null,
        id: "run-0",
        workItemId: "item-a",
        attempt: 0,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      db.insert(inputRequests)
        .values({
          id: "input-0",
          workItemId: "item-a",
          runId: "run-0",
          failureKind: "checks_failed",
          facts: "{}",
          agentMessageTruncated: false,
          askedAt: CREATED_AT,
        })
        .run();
      const before = statusChanges().length;

      expect(() =>
        repository.parkForInput({ request: REQUEST, change: PARK }),
      ).toThrow();
      expect([
        repository.findById("item-a")?.status,
        runRepository.findById("run-1")?.result,
        requestRows().map((row) => row.id),
        statusChanges().length,
      ]).toEqual(["running", "running", ["input-0"], before]);
    });
  });

  describe("startContinuation", () => {
    function start(repository: WorkItemRepository) {
      return repository.startContinuation({
        requestId: "input-1",
        run: CONTINUATION,
        change: CONTINUE,
      });
    }

    test("tells that it wrote", () => {
      const { repository } = answered();

      expect(start(repository)).toBe(true);
    });

    test("moves the item from waiting for input to running", () => {
      const { repository } = answered();

      start(repository);

      expect(repository.findById("item-a")?.status).toBe("running");
    });

    test("adds the continuation run on the worktree of the run that stopped", () => {
      const { repository, runs: runRepository } = answered();

      start(repository);

      expect(runRepository.findById("run-2")).toMatchObject({
        attempt: 2,
        branch: "feature/afk-1",
        startSha: "b".repeat(40),
        defaultBranch: "main",
        continuesRunId: "run-1",
        originRunId: null,
        phase: "preparing",
        result: "running",
        sessionId: null,
        fixCount: 0,
      });
    });

    test("points the stop at the continuation run", () => {
      const { repository, inputs } = answered();

      start(repository);

      expect(inputs.findByContinuationRunId("run-2")?.id).toBe("input-1");
    });

    test("adds a row to the history with the new run", () => {
      const { repository } = answered();

      start(repository);

      expect(statusChanges().at(-1)).toMatchObject({
        fromStatus: "awaiting_input",
        toStatus: "running",
        reason: "input_given",
        runId: "run-2",
        actor: "human",
      });
    });

    test("writes nothing when the person has not answered", () => {
      const { repository, runs: runRepository } = parked();
      const before = statusChanges().length;

      expect([
        start(repository),
        repository.findById("item-a")?.status,
        runRepository.findById("run-2"),
        statusChanges().length,
      ]).toEqual([false, "awaiting_input", undefined, before]);
    });

    test("writes nothing when the stop was closed", () => {
      const { repository, runs: runRepository } = answered();
      db.update(inputRequests).set({ closedAt: CHANGED_AT }).run();

      expect([start(repository), runRepository.findById("run-2")]).toEqual([
        false,
        undefined,
      ]);
    });

    test("writes nothing when a continuation run already started from the stop", () => {
      const { repository, runs: runRepository } = answered();
      start(repository);
      repository.setStatus("item-a", "running", "awaiting_input", change());

      expect([
        repository.startContinuation({
          requestId: "input-1",
          run: { ...CONTINUATION, id: "run-3", attempt: 3 },
          change: { ...CONTINUE, runId: "run-3" },
        }),
        runRepository.findById("run-3"),
      ]).toEqual([false, undefined]);
    });

    test("writes nothing when the item does not wait for input", () => {
      const { repository, runs: runRepository } = answered();
      repository.finish("item-a", "awaiting_input", "canceled", change());

      expect([start(repository), runRepository.findById("run-2")]).toEqual([
        false,
        undefined,
      ]);
    });

    test("writes nothing for a stop that does not exist", () => {
      const { repository } = answered();

      expect(
        repository.startContinuation({
          requestId: "missing",
          run: CONTINUATION,
          change: CONTINUE,
        }),
      ).toBe(false);
    });
  });

  describe("the changes to the open stop that come with a status change", () => {
    test("forgets the answer but keeps the note with unanswer", () => {
      const { repository, inputs } = answered();

      repository.finish("item-a", "awaiting_input", "canceled", {
        ...change(),
        inputRequests: "unanswer",
      });

      expect([
        inputs.findOpen("item-a")?.answeredAt,
        inputs.findOpen("item-a")?.note,
      ]).toEqual([null, "Use the second."]);
    });

    test("drops a note that came over MCP with unanswer", () => {
      const { repository, inputs } = parked();
      inputs.answer("input-1", "Use the second.", CHANGED_AT, "mcp");

      repository.finish("item-a", "awaiting_input", "canceled", {
        ...change(),
        inputRequests: "unanswer",
      });

      expect(inputs.findOpen("item-a")?.note).toBeNull();
    });

    test("forgets who answered with unanswer", () => {
      const { repository, inputs } = answered();

      repository.finish("item-a", "awaiting_input", "canceled", {
        ...change(),
        inputRequests: "unanswer",
      });

      expect(inputs.findOpen("item-a")?.answeredEntry).toBeNull();
    });

    test("closes the stop with close", () => {
      const { repository, inputs } = parked();

      repository.setStatus("item-a", "awaiting_input", "todo", {
        ...change(CHANGED_AT),
        inputRequests: "close",
      });

      expect(inputs.findByRunId("run-1")?.closedAt).toEqual(CHANGED_AT);
    });

    test("leaves no open stop after close, so that the item can stop again", () => {
      const { repository, inputs } = parked();

      repository.setStatus("item-a", "awaiting_input", "todo", {
        ...change(),
        inputRequests: "close",
      });

      expect(inputs.findOpen("item-a")).toBeUndefined();
    });

    test("leaves a stop that a continuation run started alone", () => {
      const { repository, inputs } = answered();
      repository.startContinuation({
        requestId: "input-1",
        run: CONTINUATION,
        change: CONTINUE,
      });

      repository.finish("item-a", "running", "canceled", {
        ...change(),
        inputRequests: "close",
      });

      expect(inputs.findByRunId("run-1")?.closedAt).toBeNull();
    });

    test("writes nothing to the stops of another item", () => {
      const { repository, inputs } = parked();
      repository.add(newItem("item-b"));

      repository.setStatus("item-b", "todo", "running", {
        ...change(),
        inputRequests: "close",
      });

      expect(inputs.findOpen("item-a")?.closedAt).toBeNull();
    });

    test("does nothing for an item without an open stop", () => {
      const { repository } = withRun();

      expect(
        repository.setStatus("item-a", "todo", "running", {
          ...change(),
          inputRequests: "unanswer",
        }),
      ).toBe(true);
    });
  });

  describe("lastStatusChange", () => {
    test("returns the last row of the history", () => {
      const { repository } = parked();

      expect(repository.lastStatusChange("item-a")).toEqual({
        from: "running",
        to: "awaiting_input",
        reason: "checks_failed",
        entry: null,
        runId: "run-1",
      });
    });

    test("returns the entry of the decision that moved the item", () => {
      const { repository } = parked();

      repository.finish("item-a", "awaiting_input", "done", {
        ...change(),
        reason: "no_change_needed",
        entry: "mcp",
      });

      expect(repository.lastStatusChange("item-a")?.entry).toBe("mcp");
    });

    test("returns nothing for an item without a history", () => {
      const { repository } = withRun();

      expect(repository.lastStatusChange("item-a")).toBeUndefined();
    });

    test("returns the row that was added last when two rows share the time", () => {
      const { repository } = running();
      repository.setStatus("item-a", "running", "paused", change());
      repository.finish("item-a", "paused", "canceled", {
        ...change(),
        reason: "cancel",
      });

      expect(repository.lastStatusChange("item-a")?.reason).toBe("cancel");
    });

    test.each([
      ["fromStatus", { fromStatus: "exploded" }],
      ["toStatus", { toStatus: "exploded" }],
      ["reason", { reason: "exploded" }],
    ])("throws when a row has a value that is not valid (%s)", (field, set) => {
      const { repository } = parked();
      db.update(workItemStatusChanges).set(set).run();

      expect(() => repository.lastStatusChange("item-a")).toThrow(
        `Invalid status change row of item item-a: ${field} invalid_value`,
      );
    });
  });

  describe("a complete deletion", () => {
    test("deletes the stops before the runs they point at", () => {
      const { repository } = answered();
      repository.startContinuation({
        requestId: "input-1",
        run: CONTINUATION,
        change: CONTINUE,
      });
      repository.markDeleted("item-a", DELETED_AT);

      repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

      expect([requestRows(), db.select().from(runsTable).all()]).toEqual([
        [],
        [],
      ]);
    });

    test("keeps the stops of the items that are kept", () => {
      const { repository } = parked();
      repository.add(newItem("item-b"));
      repository.markDeleted("item-b", DELETED_AT);

      repository.purgeDeletedBefore(DELETED_AT.getTime(), NOW_MS);

      expect(requestRows().map((row) => row.id)).toEqual(["input-1"]);
    });
  });
});

describe("purging the replies to the reviews", () => {
  // タスク `before`(消してある)と `alive` に、PR の記録、レビューの記録、返信の記録を足す。
  function addReviewsWithReplies() {
    const runRepository = createSqliteRunRepository(db);
    for (const id of ["before", "alive"]) {
      runRepository.add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-of-${id}`,
        workItemId: id,
        attempt: 1,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: CREATED_AT,
      });
      db.run(
        sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, work_item_id, decided_at) VALUES (${`PR_${id}`}, 'acme/web', 'R_1', 1, 'https://github.com/acme/web/pull/1', 'label', 'added', ${id}, 0)`,
      );
      db.run(
        sql`INSERT INTO pull_request_reviews (id, github_node_id, run_id, head_sha, viewer_login, config_sha, mode, trigger, created_at) VALUES (${`review-of-${id}`}, ${`PR_${id}`}, ${`run-of-${id}`}, 'a', 'me', 'b', 'read_only', 'reply', 0)`,
      );
      db.run(
        sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, review_id, author_is_viewer, created_at, seen_at) VALUES (${`reply-of-${id}`}, ${`PR_${id}`}, 'c', 'counted', ${`review-of-${id}`}, 0, 0, 0)`,
      );
    }
  }

  test("purges the replies that started the reviews of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addReviewsWithReplies();

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT github_node_id FROM pull_request_review_replies`),
    ).toEqual([["reply-of-alive"]]);
  });

  test("purges the records of the resolved threads of the purged items and keeps the others", () => {
    const repository = deletedAroundThreshold();
    addReviewsWithReplies();
    for (const id of ["before", "alive"]) {
      db.run(
        sql`INSERT INTO pull_request_review_thread_resolves (review_id, finding_index, previous_review_id, state, reason, attempts, updated_at) VALUES (${`review-of-${id}`}, 0, 'previous', 'resolved', NULL, 0, 0)`,
      );
    }

    repository.purgeDeletedBefore(THRESHOLD.getTime(), NOW_MS);

    expect(
      db.values(sql`SELECT review_id FROM pull_request_review_thread_resolves`),
    ).toEqual([["review-of-alive"]]);
  });
});

describe("the tasks added with a status change", () => {
  const FIX: NewWorkItem = {
    ...newItem("fix"),
    kind: "bug",
    source: "audit_defect",
  };

  function audit() {
    const repository = createSqliteWorkItemRepository(db);
    repository.add({
      ...newItem("audit"),
      kind: "investigation",
      source: "audit",
      status: "running",
    });
    return repository;
  }

  const change = {
    at: CHANGED_AT,
    actor: "factory",
    runId: null,
    addedItems: [FIX],
  } as const;

  test.each(["reported", "done"] as const)(
    "are stored when the audit becomes %s",
    (status) => {
      const repository = audit();

      if (status === "reported") {
        repository.setStatus("audit", "running", status, {
          ...change,
          reason: "reported",
        });
      } else {
        repository.finish("audit", "running", status, {
          ...change,
          reason: "audit_recorded",
        });
      }

      expect(repository.findById("fix")).toMatchObject({
        source: "audit_defect",
        status: "todo",
      });
    },
  );

  test("are not stored when the audit already moved", () => {
    const repository = audit();

    repository.setStatus("audit", "paused", "running", {
      ...change,
      reason: "resume",
    });

    expect(repository.findById("fix")).toBeUndefined();
  });
});
