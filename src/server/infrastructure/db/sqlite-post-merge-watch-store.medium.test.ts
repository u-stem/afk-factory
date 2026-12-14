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
    /** マージの後の結果。実行の更新(`RunChanges`)には、この列がないため、別に書く。 */
    results?: { postMergeCi?: string; revertedAt?: Date };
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
  if (options.results !== undefined) {
    db.update(runs).set(options.results).where(eq(runs.id, id)).run();
  }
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

describe("recordCi and recordRevert against a seen mark", () => {
  const FOUND_AT = new Date("2026-12-06T00:00:00.000Z");
  const SEEN_AT = new Date("2026-12-07T00:00:00.000Z");

  function seenAtOf(runId: string) {
    return db
      .select({ at: runs.postMergeSeenAt })
      .from(runs)
      .where(eq(runs.id, runId))
      .get()?.at;
  }

  test("clears the mark when a revert is found after a failed CI was seen", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });
    db.update(runs).set({ postMergeSeenAt: SEEN_AT }).run();

    createSqlitePostMergeWatchStore(db).recordRevert("run-1", FOUND_AT);

    expect(seenAtOf("run-1")).toBeNull();
  });

  test("clears the mark when a failed CI is decided after a revert was seen", () => {
    addMerge("run-1", { merged: MERGED_AT, results: { revertedAt: FOUND_AT } });
    db.update(runs).set({ postMergeSeenAt: SEEN_AT }).run();

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "failed");

    expect(seenAtOf("run-1")).toBeNull();
  });

  test("keeps the mark when a passed CI is decided after a revert was seen", () => {
    addMerge("run-1", { merged: MERGED_AT, results: { revertedAt: FOUND_AT } });
    db.update(runs).set({ postMergeSeenAt: SEEN_AT }).run();

    createSqlitePostMergeWatchStore(db).recordCi("run-1", "passed");

    expect(seenAtOf("run-1")).toEqual(SEEN_AT);
  });
});

describe("listUnseenProblems", () => {
  const FOUND_AT = new Date("2026-12-06T00:00:00.000Z");

  test("returns a run whose CI failed", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });

    expect(createSqlitePostMergeWatchStore(db).listUnseenProblems()).toEqual([
      {
        runId: "run-1",
        workItemId: "item-run-1",
        problem: "ci_failed",
        seen: false,
      },
    ]);
  });

  test("returns a run whose merge was reverted", () => {
    addMerge("run-1", { merged: MERGED_AT, results: { revertedAt: FOUND_AT } });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listUnseenProblems()
        .map((found) => found.problem),
    ).toEqual(["reverted"]);
  });

  test("names both problems of one run once", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed", revertedAt: FOUND_AT },
    });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listUnseenProblems()
        .map((found) => found.problem),
    ).toEqual(["both"]);
  });

  test("leaves out a run whose CI passed", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "passed" },
    });

    expect(createSqlitePostMergeWatchStore(db).listUnseenProblems()).toEqual(
      [],
    );
  });

  test("leaves out a run whose problem was marked seen", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });
    db.update(runs).set({ postMergeSeenAt: FOUND_AT }).run();

    expect(createSqlitePostMergeWatchStore(db).listUnseenProblems()).toEqual(
      [],
    );
  });

  test("leaves out a run of a deleted item", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });
    createSqliteWorkItemRepository(db).markDeleted("item-run-1", FOUND_AT);

    expect(createSqlitePostMergeWatchStore(db).listUnseenProblems()).toEqual(
      [],
    );
  });

  test("lists the runs from the oldest started", () => {
    addMerge("run-b", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });
    addMerge("run-a", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listUnseenProblems()
        .map((found) => found.runId),
    ).toEqual(["run-a", "run-b"]);
  });

  test("throws for a CI result that is not a known value", () => {
    addMerge("run-1", { merged: MERGED_AT, results: { revertedAt: FOUND_AT } });
    db.update(runs).set({ postMergeCi: "green" }).run();

    expect(() =>
      createSqlitePostMergeWatchStore(db).listUnseenProblems(),
    ).toThrow("Invalid run row run-1: postMergeCi invalid_value");
  });
});

describe("findProblem", () => {
  const FOUND_AT = new Date("2026-12-06T00:00:00.000Z");

  test("returns the problem of the item, seen or not", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });
    db.update(runs).set({ postMergeSeenAt: FOUND_AT }).run();

    expect(
      createSqlitePostMergeWatchStore(db).findProblem("item-run-1"),
    ).toEqual({
      runId: "run-1",
      workItemId: "item-run-1",
      problem: "ci_failed",
      seen: true,
    });
  });

  test("returns null for an item whose CI passed", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "passed" },
    });

    expect(
      createSqlitePostMergeWatchStore(db).findProblem("item-run-1"),
    ).toBeNull();
  });

  test("returns null for an item without a merge", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });
    db.update(runs).set({ mergeCommitSha: null }).run();

    expect(
      createSqlitePostMergeWatchStore(db).findProblem("item-run-1"),
    ).toBeNull();
  });

  test("returns null for an item that does not exist", () => {
    expect(createSqlitePostMergeWatchStore(db).findProblem("nope")).toBeNull();
  });
});

describe("markProblemSeen", () => {
  const FOUND_AT = new Date("2026-12-06T00:00:00.000Z");
  const SEEN_AT = new Date("2026-12-07T00:00:00.000Z");

  function seenAtOf(runId: string) {
    return db
      .select({ at: runs.postMergeSeenAt })
      .from(runs)
      .where(eq(runs.id, runId))
      .get()?.at;
  }

  test("writes the time when the problem matches what was seen", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed" },
    });

    createSqlitePostMergeWatchStore(db).markProblemSeen(
      "item-run-1",
      "ci_failed",
      SEEN_AT,
    );

    expect(seenAtOf("run-1")).toEqual(SEEN_AT);
  });

  test("answers true when it wrote", () => {
    addMerge("run-1", { merged: MERGED_AT, results: { revertedAt: FOUND_AT } });

    expect(
      createSqlitePostMergeWatchStore(db).markProblemSeen(
        "item-run-1",
        "reverted",
        SEEN_AT,
      ),
    ).toBe(true);
  });

  test("keeps the problem unseen when a newer problem came after what was seen", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed", revertedAt: FOUND_AT },
    });

    createSqlitePostMergeWatchStore(db).markProblemSeen(
      "item-run-1",
      "ci_failed",
      SEEN_AT,
    );

    expect(seenAtOf("run-1")).toBeNull();
  });

  test("answers false when what was seen differs from the problem", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "failed", revertedAt: FOUND_AT },
    });

    expect(
      createSqlitePostMergeWatchStore(db).markProblemSeen(
        "item-run-1",
        "ci_failed",
        SEEN_AT,
      ),
    ).toBe(false);
  });

  test("answers false for an item without a problem", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      results: { postMergeCi: "passed" },
    });

    expect(
      createSqlitePostMergeWatchStore(db).markProblemSeen(
        "item-run-1",
        "ci_failed",
        SEEN_AT,
      ),
    ).toBe(false);
  });

  test("answers false for an item that does not exist", () => {
    expect(
      createSqlitePostMergeWatchStore(db).markProblemSeen(
        "nope",
        "ci_failed",
        SEEN_AT,
      ),
    ).toBe(false);
  });
});

describe("an item with two runs that have a merge commit", () => {
  const LATER = new Date("2026-12-03T00:00:00.000Z");
  const FOUND_AT = new Date("2026-12-06T00:00:00.000Z");

  // 作業項目 `item-run-old` に、あとから始めた2つ目の実行を足す。どちらも、マージのコミットを持つ。
  function addTwoRuns(results: {
    old: { postMergeCi?: string; revertedAt?: Date };
    newer: { postMergeCi?: string; revertedAt?: Date };
  }) {
    addMerge("run-old", { merged: MERGED_AT, results: results.old });
    const repository = createSqliteRunRepository(db);
    repository.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-new",
      workItemId: "item-run-old",
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-run-new",
      startedAt: LATER,
    });
    repository.update("run-new", { prNumber: 8, mergeCommitSha: SHA });
    db.update(runs).set(results.newer).where(eq(runs.id, "run-new")).run();
  }

  test("lists no problem when only the older run has one", () => {
    addTwoRuns({
      old: { postMergeCi: "failed" },
      newer: { postMergeCi: "passed" },
    });

    expect(createSqlitePostMergeWatchStore(db).listUnseenProblems()).toEqual(
      [],
    );
  });

  test("finds no problem of the item when only the older run has one", () => {
    addTwoRuns({
      old: { postMergeCi: "failed" },
      newer: { postMergeCi: "passed" },
    });

    expect(
      createSqlitePostMergeWatchStore(db).findProblem("item-run-old"),
    ).toBeNull();
  });

  test("lists the problem of the newer run when only it has one", () => {
    addTwoRuns({
      old: { postMergeCi: "passed" },
      newer: { revertedAt: FOUND_AT },
    });

    expect(
      createSqlitePostMergeWatchStore(db)
        .listUnseenProblems()
        .map((found) => [found.runId, found.problem]),
    ).toEqual([["run-new", "reverted"]]);
  });

  test("finds the problem of the newer run when only it has one", () => {
    addTwoRuns({
      old: { postMergeCi: "passed" },
      newer: { revertedAt: FOUND_AT },
    });

    expect(
      createSqlitePostMergeWatchStore(db).findProblem("item-run-old")?.runId,
    ).toBe("run-new");
  });

  test("marks the problem of the newer run as seen", () => {
    addTwoRuns({
      old: { postMergeCi: "passed" },
      newer: { revertedAt: FOUND_AT },
    });
    const store = createSqlitePostMergeWatchStore(db);

    store.markProblemSeen("item-run-old", "reverted", FOUND_AT);

    expect(store.listUnseenProblems()).toEqual([]);
  });
});
