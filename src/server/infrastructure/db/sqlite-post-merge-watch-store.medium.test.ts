import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { RunChanges } from "@/server/application/ports/run-repository";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { runs, workItemStatusChanges } from "@/server/infrastructure/db/schema";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T00:00:00.000Z");
const SHA = "e".repeat(40);

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

// 作業項目と、PR を作った実行を足す。`merged` の時刻を渡すと、その時刻に PR のマージを取り込んだ履歴も足す。
function addMerge(
  id: string,
  options: {
    changes?: RunChanges;
    merged?: Date;
    reason?: string;
    kind?: "feature" | "bug" | "setup";
  } = {},
) {
  createSqliteWorkItemRepository(db).add({
    id: `item-${id}`,
    source: "ui",
    title: `Title of ${id}`,
    kind: options.kind ?? "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  const repository = createSqliteRunRepository(db);
  repository.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: `item-${id}`,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: CREATED_AT,
  });
  repository.update(id, {
    prNumber: 7,
    defaultBranch: "main",
    mergeCommitSha: SHA,
    ...options.changes,
  });
  if (options.merged !== undefined) {
    db.insert(workItemStatusChanges)
      .values({
        workItemId: `item-${id}`,
        runId: id,
        fromStatus: "in_review",
        toStatus: "done",
        changedAt: options.merged,
        reason: options.reason ?? "pr_merged",
        actor: "factory",
      })
      .run();
  }
}

function ciOf(runId: string) {
  return db
    .select({ ci: runs.postMergeCi })
    .from(runs)
    .where(eq(runs.id, runId))
    .get()?.ci;
}

describe("listWatched", () => {
  test("returns a merge that was ingested inside the window", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(
      createSqlitePostMergeWatchStore(db).listWatched(CREATED_AT.getTime()),
    ).toEqual([
      {
        runId: "run-1",
        repository: "acme/web",
        prNumber: 7,
        mergeCommitSha: SHA,
        defaultBranch: "main",
        mergedAt: MERGED_AT,
        postMergeCi: null,
        revertedAt: null,
      },
    ]);
  });

  test("returns a merge that was ingested exactly at the start of the window", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listWatched(MERGED_AT.getTime())
        .map((merge) => merge.runId),
    ).toEqual(["run-1"]);
  });

  test("leaves out a merge that was ingested before the window", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(
      createSqlitePostMergeWatchStore(db).listWatched(MERGED_AT.getTime() + 1),
    ).toEqual([]);
  });

  test("leaves out a merge without a merge commit", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ mergeCommitSha: null }).run();

    expect(
      createSqlitePostMergeWatchStore(db).listWatched(CREATED_AT.getTime()),
    ).toEqual([]);
  });

  test("leaves out a merge of a setup item", () => {
    addMerge("run-1", { merged: MERGED_AT, kind: "setup" });

    expect(
      createSqlitePostMergeWatchStore(db).listWatched(CREATED_AT.getTime()),
    ).toEqual([]);
  });

  test("returns a merge of an item of the implementation flow other than a feature", () => {
    addMerge("run-1", { merged: MERGED_AT, kind: "bug" });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listWatched(CREATED_AT.getTime())
        .map((merge) => merge.runId),
    ).toEqual(["run-1"]);
  });

  test("leaves out a run whose pull request was closed", () => {
    addMerge("run-1", { merged: MERGED_AT, reason: "pr_closed" });

    expect(
      createSqlitePostMergeWatchStore(db).listWatched(CREATED_AT.getTime()),
    ).toEqual([]);
  });

  test("returns a merge whose CI result is decided while no revert is found", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ postMergeCi: "passed" }).run();

    expect(
      createSqlitePostMergeWatchStore(db)
        .listWatched(CREATED_AT.getTime())
        .map((merge) => merge.postMergeCi),
    ).toEqual(["passed"]);
  });

  test("returns a merge whose revert is found while the CI result is not decided", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ revertedAt: MERGED_AT }).run();

    expect(
      createSqlitePostMergeWatchStore(db)
        .listWatched(CREATED_AT.getTime())
        .map((merge) => merge.revertedAt),
    ).toEqual([MERGED_AT]);
  });

  test("leaves out a merge with both results decided", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ postMergeCi: "none", revertedAt: MERGED_AT }).run();

    expect(
      createSqlitePostMergeWatchStore(db).listWatched(CREATED_AT.getTime()),
    ).toEqual([]);
  });

  test("throws for a CI result that is not a known value", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ postMergeCi: "green" }).run();

    expect(() =>
      createSqlitePostMergeWatchStore(db).listWatched(CREATED_AT.getTime()),
    ).toThrow("Invalid run row run-1: postMergeCi invalid_value");
  });

  test("lists the merges from the oldest ingested", () => {
    addMerge("run-b", { merged: MERGED_AT });
    addMerge("run-a", { merged: new Date(MERGED_AT.getTime() + 1000) });
    addMerge("run-0", { merged: new Date(MERGED_AT.getTime() - 1000) });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listWatched(CREATED_AT.getTime())
        .map((merge) => merge.runId),
    ).toEqual(["run-0", "run-b", "run-a"]);
  });
});

describe("recordCi", () => {
  test("writes the result of a run that has none yet", () => {
    addMerge("run-1", { merged: MERGED_AT });

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "failed");

    expect(ciOf("run-1")).toBe("failed");
  });

  test("answers true when it wrote", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(
      createSqlitePostMergeWatchStore(db).recordCi("run-1", "passed"),
    ).toBe(true);
  });

  test("keeps a result that is already decided", () => {
    addMerge("run-1", { merged: MERGED_AT });
    const store = createSqlitePostMergeWatchStore(db);
    store.recordCi("run-1", "passed");

    store.recordCi("run-1", "failed");

    expect(ciOf("run-1")).toBe("passed");
  });

  test("answers false when the result is already decided", () => {
    addMerge("run-1", { merged: MERGED_AT });
    const store = createSqlitePostMergeWatchStore(db);
    store.recordCi("run-1", "passed");

    expect(store.recordCi("run-1", "failed")).toBe(false);
  });

  test("answers false for a run that does not exist", () => {
    expect(createSqlitePostMergeWatchStore(db).recordCi("nope", "passed")).toBe(
      false,
    );
  });
});

describe("recordRevert", () => {
  const FOUND_AT = new Date("2026-12-06T00:00:00.000Z");

  function revertedAtOf(runId: string) {
    return db
      .select({ at: runs.revertedAt })
      .from(runs)
      .where(eq(runs.id, runId))
      .get()?.at;
  }

  test("writes the time of a run that has none yet", () => {
    addMerge("run-1", { merged: MERGED_AT });

    createSqlitePostMergeWatchStore(db).recordRevert("run-1", FOUND_AT);

    expect(revertedAtOf("run-1")).toEqual(FOUND_AT);
  });

  test("answers true when it wrote", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(
      createSqlitePostMergeWatchStore(db).recordRevert("run-1", FOUND_AT),
    ).toBe(true);
  });

  test("keeps the time that was found first", () => {
    addMerge("run-1", { merged: MERGED_AT });
    const store = createSqlitePostMergeWatchStore(db);
    store.recordRevert("run-1", FOUND_AT);

    store.recordRevert("run-1", new Date(FOUND_AT.getTime() + 1000));

    expect(revertedAtOf("run-1")).toEqual(FOUND_AT);
  });

  test("answers false when the time is already written", () => {
    addMerge("run-1", { merged: MERGED_AT });
    const store = createSqlitePostMergeWatchStore(db);
    store.recordRevert("run-1", FOUND_AT);

    expect(store.recordRevert("run-1", FOUND_AT)).toBe(false);
  });

  test("answers false for a run that does not exist", () => {
    expect(
      createSqlitePostMergeWatchStore(db).recordRevert("nope", FOUND_AT),
    ).toBe(false);
  });
});
