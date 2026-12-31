import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T00:00:00.000Z");
const DECIDED_AT = new Date("2026-12-05T00:10:00.000Z");
const SHA = "e".repeat(40);

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// タスクと、PR を作った実行を足す。`status` を渡すと、タスクをその状態にして、`merged` の時刻に PR のマージを取り込んだ履歴も足す。
function addMerge(
  id: string,
  options: {
    status?: "merge_checking" | "done" | "in_review";
    merged?: Date;
    ci?: string;
    kind?: "feature" | "bug" | "setup";
    mergeCommitSha?: string | null;
  } = {},
) {
  const status = options.status ?? "merge_checking";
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
  db.update(workItems)
    .set({ status })
    .where(eq(workItems.id, `item-${id}`))
    .run();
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
    ...(options.mergeCommitSha === null
      ? {}
      : { mergeCommitSha: options.mergeCommitSha ?? SHA }),
  });
  if (options.ci !== undefined) {
    db.update(runs)
      .set({ postMergeCi: options.ci })
      .where(eq(runs.id, id))
      .run();
  }
  db.insert(workItemStatusChanges)
    .values({
      workItemId: `item-${id}`,
      runId: id,
      fromStatus: "in_review",
      toStatus: status === "in_review" ? "in_review" : "merge_checking",
      changedAt: options.merged ?? MERGED_AT,
      reason: "pr_merged",
      actor: "factory",
    })
    .run();
}

function ciOf(runId: string) {
  return db
    .select({ ci: runs.postMergeCi })
    .from(runs)
    .where(eq(runs.id, runId))
    .get()?.ci;
}

function itemOf(id: string) {
  return db
    .select({ status: workItems.status, finishedAt: workItems.finishedAt })
    .from(workItems)
    .where(eq(workItems.id, id))
    .get();
}

function historyOf(id: string) {
  return db
    .select({
      from: workItemStatusChanges.fromStatus,
      to: workItemStatusChanges.toStatus,
      reason: workItemStatusChanges.reason,
      actor: workItemStatusChanges.actor,
      runId: workItemStatusChanges.runId,
      at: workItemStatusChanges.changedAt,
    })
    .from(workItemStatusChanges)
    .where(eq(workItemStatusChanges.workItemId, id))
    .all();
}

describe("listChecking", () => {
  test("returns an item that waits for the CI with its merge", () => {
    addMerge("run-1");

    expect(createSqlitePostMergeWatchStore(db).listChecking()).toEqual([
      {
        runId: "run-1",
        workItemId: "item-run-1",
        repository: "acme/web",
        prNumber: 7,
        mergeCommitSha: SHA,
        mergedAt: MERGED_AT,
        ci: null,
      },
    ]);
  });

  test("returns the decided result of an item that still waits", () => {
    addMerge("run-1", { ci: "failed" });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listChecking()
        .map((check) => check.ci),
    ).toEqual(["failed"]);
  });

  test("leaves out an item that is done", () => {
    addMerge("run-1", { status: "done" });

    expect(createSqlitePostMergeWatchStore(db).listChecking()).toEqual([]);
  });

  test("leaves out an item that waits for the review of its pull request", () => {
    addMerge("run-1", { status: "in_review" });

    expect(createSqlitePostMergeWatchStore(db).listChecking()).toEqual([]);
  });

  test("leaves out an item without a merge commit", () => {
    addMerge("run-1", { mergeCommitSha: null });

    expect(createSqlitePostMergeWatchStore(db).listChecking()).toEqual([]);
  });

  test("returns an item that was deleted while it waited", () => {
    addMerge("run-1");
    createSqliteWorkItemRepository(db).markDeleted("item-run-1", DECIDED_AT);

    expect(
      createSqlitePostMergeWatchStore(db)
        .listChecking()
        .map((check) => check.runId),
    ).toEqual(["run-1"]);
  });

  test("takes the merge row of the latest wait of an item that was merged twice", () => {
    addMerge("run-1");
    db.insert(workItemStatusChanges)
      .values({
        workItemId: "item-run-1",
        runId: "run-1",
        fromStatus: "in_review",
        toStatus: "merge_checking",
        changedAt: DECIDED_AT,
        reason: "pr_merged",
        actor: "factory",
      })
      .run();

    expect(
      createSqlitePostMergeWatchStore(db)
        .listChecking()
        .map((check) => check.mergedAt),
    ).toEqual([DECIDED_AT]);
  });

  test("lists the items from the oldest merge", () => {
    addMerge("run-b", { merged: MERGED_AT });
    addMerge("run-a", { merged: new Date(MERGED_AT.getTime() + 1000) });
    addMerge("run-0", { merged: new Date(MERGED_AT.getTime() - 1000) });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listChecking()
        .map((check) => check.runId),
    ).toEqual(["run-0", "run-b", "run-a"]);
  });

  test("throws for a CI result that is not a known value", () => {
    addMerge("run-1", { ci: "green" });

    expect(() => createSqlitePostMergeWatchStore(db).listChecking()).toThrow(
      "Invalid run row run-1: postMergeCi invalid_value",
    );
  });
});

describe("findRecord", () => {
  test("returns the merge time and the result of the item", () => {
    addMerge("run-1", { status: "done", ci: "passed" });

    expect(
      createSqlitePostMergeWatchStore(db).findRecord("item-run-1"),
    ).toEqual({ runId: "run-1", mergedAt: MERGED_AT, ci: "passed" });
  });

  test("returns a result that is not decided yet as null", () => {
    addMerge("run-1");

    expect(
      createSqlitePostMergeWatchStore(db).findRecord("item-run-1")?.ci,
    ).toBeNull();
  });

  test("returns the latest merge of an item that was merged twice", () => {
    addMerge("run-1");
    db.insert(workItemStatusChanges)
      .values({
        workItemId: "item-run-1",
        runId: "run-1",
        fromStatus: "in_review",
        toStatus: "merge_checking",
        changedAt: DECIDED_AT,
        reason: "pr_merged",
        actor: "factory",
      })
      .run();

    expect(
      createSqlitePostMergeWatchStore(db).findRecord("item-run-1")?.mergedAt,
    ).toEqual(DECIDED_AT);
  });

  test("returns null for an item that was not merged", () => {
    expect(createSqlitePostMergeWatchStore(db).findRecord("nope")).toBeNull();
  });

  test("throws for a CI result that is not a known value", () => {
    addMerge("run-1", { status: "done", ci: "green" });

    expect(() =>
      createSqlitePostMergeWatchStore(db).findRecord("item-run-1"),
    ).toThrow("Invalid run row run-1: postMergeCi invalid_value");
  });
});

describe("recordCi", () => {
  test.each([
    ["passed", "post_merge_ci_passed"],
    ["none", "post_merge_ci_none"],
  ] as const)(
    "writes %s, finishes the item and records the history with the reason %s",
    (result, reason) => {
      addMerge("run-1");

      createSqlitePostMergeWatchStore(db).recordCi("run-1", result, DECIDED_AT);

      expect([
        ciOf("run-1"),
        itemOf("item-run-1"),
        historyOf("item-run-1")[1],
      ]).toEqual([
        result,
        { status: "done", finishedAt: DECIDED_AT },
        {
          from: "merge_checking",
          to: "done",
          reason,
          actor: "factory",
          runId: "run-1",
          at: DECIDED_AT,
        },
      ]);
    },
  );

  test("writes a failure but keeps the item waiting for a person", () => {
    addMerge("run-1");

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "failed", DECIDED_AT);

    expect(
      [
        ciOf("run-1"),
        itemOf("item-run-1")?.status,
        historyOf("item-run-1"),
      ].map((value) => (Array.isArray(value) ? value.length : value)),
    ).toEqual(["failed", "merge_checking", 1]);
  });

  test("answers true when it wrote", () => {
    addMerge("run-1");

    expect(
      createSqlitePostMergeWatchStore(db).recordCi(
        "run-1",
        "passed",
        DECIDED_AT,
      ),
    ).toBe(true);
  });

  test("turns a failure into a pass, finishes the item and records the history", () => {
    addMerge("run-1", { ci: "failed" });

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "passed", DECIDED_AT);

    expect([
      ciOf("run-1"),
      itemOf("item-run-1"),
      historyOf("item-run-1")[1]?.reason,
    ]).toEqual([
      "passed",
      { status: "done", finishedAt: DECIDED_AT },
      "post_merge_ci_passed",
    ]);
  });

  test("keeps a failure when the checks disappeared", () => {
    addMerge("run-1", { ci: "failed" });

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "none", DECIDED_AT);

    expect([ciOf("run-1"), itemOf("item-run-1")?.status]).toEqual([
      "failed",
      "merge_checking",
    ]);
  });

  test("keeps the failure of an item that a person already finished", () => {
    addMerge("run-1", { status: "done", ci: "failed" });

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "passed", DECIDED_AT);

    expect([ciOf("run-1"), historyOf("item-run-1").length]).toEqual([
      "failed",
      1,
    ]);
  });

  test("answers false when the failure is already recorded", () => {
    addMerge("run-1", { ci: "failed" });

    expect(
      createSqlitePostMergeWatchStore(db).recordCi(
        "run-1",
        "failed",
        DECIDED_AT,
      ),
    ).toBe(false);
  });

  test("writes nothing for an item that is not waiting for the CI any more", () => {
    addMerge("run-1", { status: "done" });

    expect(
      createSqlitePostMergeWatchStore(db).recordCi(
        "run-1",
        "passed",
        DECIDED_AT,
      ),
    ).toBe(false);
  });

  test("keeps the result empty for an item that is not waiting for the CI any more", () => {
    addMerge("run-1", { status: "done" });

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "failed", DECIDED_AT);

    expect(ciOf("run-1")).toBeNull();
  });

  test("answers false for a run that does not exist", () => {
    expect(
      createSqlitePostMergeWatchStore(db).recordCi(
        "nope",
        "passed",
        DECIDED_AT,
      ),
    ).toBe(false);
  });

  test("finishes an item that was deleted while it waited", () => {
    addMerge("run-1");
    createSqliteWorkItemRepository(db).markDeleted("item-run-1", CREATED_AT);

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "passed", DECIDED_AT);

    expect(itemOf("item-run-1")?.status).toBe("done");
  });
});

describe("releaseUnwatched", () => {
  test("finishes the item without a result, with the reason post_merge_unwatched", () => {
    addMerge("run-1");

    createSqlitePostMergeWatchStore(db).releaseUnwatched("run-1", DECIDED_AT);

    expect([
      ciOf("run-1"),
      itemOf("item-run-1"),
      historyOf("item-run-1")[1],
    ]).toEqual([
      null,
      { status: "done", finishedAt: DECIDED_AT },
      {
        from: "merge_checking",
        to: "done",
        reason: "post_merge_unwatched",
        actor: "factory",
        runId: "run-1",
        at: DECIDED_AT,
      },
    ]);
  });

  test("answers true when it finished the item", () => {
    addMerge("run-1");

    expect(
      createSqlitePostMergeWatchStore(db).releaseUnwatched("run-1", DECIDED_AT),
    ).toBe(true);
  });

  test("answers false for an item that is done", () => {
    addMerge("run-1", { status: "done" });

    expect(
      createSqlitePostMergeWatchStore(db).releaseUnwatched("run-1", DECIDED_AT),
    ).toBe(false);
  });

  test("answers false for an item whose result is decided", () => {
    addMerge("run-1", { ci: "failed" });

    expect(
      createSqlitePostMergeWatchStore(db).releaseUnwatched("run-1", DECIDED_AT),
    ).toBe(false);
  });
});

describe("finishRecovered", () => {
  test("finishes the item, keeps the failure and records the history", () => {
    addMerge("run-1", { ci: "failed" });

    createSqlitePostMergeWatchStore(db).finishRecovered("run-1", DECIDED_AT);

    expect([
      ciOf("run-1"),
      itemOf("item-run-1"),
      historyOf("item-run-1")[1],
    ]).toEqual([
      "failed",
      { status: "done", finishedAt: DECIDED_AT },
      {
        from: "merge_checking",
        to: "done",
        reason: "post_merge_ci_recovered",
        actor: "factory",
        runId: "run-1",
        at: DECIDED_AT,
      },
    ]);
  });

  test("answers true when it finished the item", () => {
    addMerge("run-1", { ci: "failed" });

    expect(
      createSqlitePostMergeWatchStore(db).finishRecovered("run-1", DECIDED_AT),
    ).toBe(true);
  });

  test("answers false for an item that a person already finished", () => {
    addMerge("run-1", { status: "done", ci: "failed" });

    expect(
      createSqlitePostMergeWatchStore(db).finishRecovered("run-1", DECIDED_AT),
    ).toBe(false);
  });

  test("answers false for an item whose CI did not fail", () => {
    addMerge("run-1");

    expect(
      createSqlitePostMergeWatchStore(db).finishRecovered("run-1", DECIDED_AT),
    ).toBe(false);
  });
});
