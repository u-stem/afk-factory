import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { RunChanges } from "@/server/application/ports/run-repository";
import { AUDIT_MIN_INTERVAL_MS } from "@/server/domain/merged-audit";
import type { NewWorkItem } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  pullRequestReviews,
  reviewHandoffs,
  runs,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteMergedAuditStore } from "@/server/infrastructure/db/sqlite-merged-audit-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T00:00:00.000Z");
const SINCE = new Date("2026-12-04T00:00:00.000Z");
const SHA = "e".repeat(40);

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function store() {
  return createSqliteMergedAuditStore(db);
}

function candidates(since: Date = SINCE) {
  return store().listCandidates(since.getTime());
}

function newItem(
  id: string,
  overrides: Partial<NewWorkItem> = {},
): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: `Description of ${id}`,
    productId: null,
    repository: null,
    source: "ui",
    status: "todo",
    causedBy: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

// 作業項目と、PR を作った実行を足す。`merged` の時刻を渡すと、その時刻に PR のマージを取り込んだ履歴も足す。
function addMerge(
  id: string,
  options: {
    changes?: RunChanges;
    merged?: Date;
    item?: Partial<NewWorkItem>;
  } = {},
) {
  createSqliteWorkItemRepository(db).add(
    newItem(`item-${id}`, options.item ?? {}),
  );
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
    prUrl: "https://github.com/acme/web/pull/7",
    mergeCommitSha: SHA,
    ...options.changes,
  });
  if (options.merged !== undefined)
    addStatusChange(id, "pr_merged", options.merged);
}

// PR を作った実行の PR への、修正の実行を足す。
function addRevisionRun(
  id: string,
  changes: RunChanges = {},
  originRunId = "run-1",
) {
  const repository = createSqliteRunRepository(db);
  repository.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: `item-${originRunId}`,
    attempt: 2,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: MERGED_AT,
  });
  repository.update(id, { originRunId, ...changes });
}

function addStatusChange(runId: string, reason: string, at: Date) {
  db.insert(workItemStatusChanges)
    .values({
      workItemId: `item-${runId}`,
      runId,
      fromStatus: "in_review",
      toStatus: "done",
      changedAt: at,
      reason,
      actor: "factory",
    })
    .run();
}

// 監査の項目を足す。見直す PR は、実行の ID で指す。
function addAudit(id: string, runId: string, at: Date = MERGED_AT): boolean {
  return store().add({
    item: newItem(id, {
      kind: "investigation",
      source: "audit",
      createdAt: at,
      updatedAt: at,
    }),
    audit: { runId, mergeCommitSha: SHA },
  });
}

// 監査の項目を、完了にする。
function finishAudit(id: string) {
  createSqliteWorkItemRepository(db).finish(id, "todo", "done", {
    at: MERGED_AT,
    actor: "human",
    reason: "confirmed",
    runId: null,
  });
}

describe("listCandidates", () => {
  test("returns a merged pull request with the facts that the audit needs", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(candidates()).toEqual([
      {
        runId: "run-1",
        workItemId: "item-run-1",
        repository: "acme/web",
        prNumber: 7,
        prUrl: "https://github.com/acme/web/pull/7",
        mergeCommitSha: SHA,
        mergedAt: MERGED_AT,
        risk: null,
      },
    ]);
  });

  test("returns a merge that was ingested exactly at the start of the window", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(candidates(MERGED_AT).map((entry) => entry.runId)).toEqual([
      "run-1",
    ]);
  });

  test("leaves out a merge that was ingested before the window", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(candidates(new Date(MERGED_AT.getTime() + 1))).toEqual([]);
  });

  test("leaves out a run without a merge commit", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ mergeCommitSha: null }).run();

    expect(candidates()).toEqual([]);
  });

  test("leaves out a run without a pull request number", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ prNumber: null }).run();

    expect(candidates()).toEqual([]);
  });

  test("leaves out a pull request that was closed without a merge", () => {
    addMerge("run-1");
    addStatusChange("run-1", "pr_closed", MERGED_AT);

    expect(candidates()).toEqual([]);
  });

  test("returns a pull request of a setup item", () => {
    addMerge("run-1", { merged: MERGED_AT, item: { kind: "setup" } });

    expect(candidates().map((entry) => entry.runId)).toEqual(["run-1"]);
  });

  test("returns a pull request whose item was deleted", () => {
    addMerge("run-1", { merged: MERGED_AT });
    createSqliteWorkItemRepository(db).markDeleted("item-run-1", MERGED_AT);

    expect(candidates().map((entry) => entry.runId)).toEqual(["run-1"]);
  });

  test("returns a pull request once even if the merge was written twice", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addStatusChange("run-1", "pr_merged", MERGED_AT);

    expect(candidates()).toHaveLength(1);
  });

  test("leaves out a pull request that an audit already looks at", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(candidates()).toEqual([]);
  });

  test("keeps a pull request whose audit is deleted but not purged out", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    createSqliteWorkItemRepository(db).markDeleted("audit-1", MERGED_AT);

    expect(candidates()).toEqual([]);
  });

  test("returns a pull request again once its audit is gone", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    db.run(sql`DELETE FROM audits`);

    expect(candidates().map((entry) => entry.runId)).toEqual(["run-1"]);
  });

  describe("risk", () => {
    function risk() {
      return candidates()[0]?.risk;
    }

    test("reads the risk that the run recorded", () => {
      addMerge("run-1", {
        merged: MERGED_AT,
        changes: { risk: { tier: "medium", reasons: ["medium_change"] } },
      });

      expect(risk()).toEqual({ tier: "medium", reasons: ["medium_change"] });
    });

    test("takes the highest risk among the run and its revision runs", () => {
      addMerge("run-1", {
        merged: MERGED_AT,
        changes: { risk: { tier: "low", reasons: [] } },
      });
      addRevisionRun("run-2", {
        risk: { tier: "high", reasons: ["migrations"] },
      });

      expect(risk()).toEqual({ tier: "high", reasons: ["migrations"] });
    });

    test("takes the risk of a revision run when the run recorded none", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addRevisionRun("run-2", {
        risk: { tier: "medium", reasons: ["medium_change"] },
      });

      expect(risk()).toEqual({ tier: "medium", reasons: ["medium_change"] });
    });

    test("has no risk when the stored tier is not a tier", () => {
      addMerge("run-1", { merged: MERGED_AT });
      db.run(
        sql`UPDATE runs SET risk_tier = 'critical', risk_reasons = '[]' WHERE id = 'run-1'`,
      );

      expect(risk()).toBeNull();
    });

    test("leaves out the revision runs of another pull request", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addMerge("run-9", { merged: MERGED_AT });
      addRevisionRun(
        "run-2",
        { risk: { tier: "high", reasons: ["migrations"] } },
        "run-9",
      );

      expect(
        candidates().find((entry) => entry.runId === "run-1")?.risk,
      ).toBeNull();
    });
  });
});

describe("readEvidence", () => {
  function evidenceOf(runId = "run-1") {
    const [candidate] = candidates().filter((entry) => entry.runId === runId);
    if (candidate === undefined) throw new Error(`No candidate ${runId}`);
    return store().readEvidence(candidate);
  }

  test("reads the title and the description of the original item", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(evidenceOf()).toMatchObject({
      originalTitle: "Title of item-run-1",
      originalDescription: "Description of item-run-1",
    });
  });

  test("reads the human commits, the CI and the revert of the run", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      changes: { humanCommitCount: 2 },
    });
    db.update(runs).set({ postMergeCi: "failed", revertedAt: MERGED_AT }).run();

    expect(evidenceOf()).toMatchObject({
      humanCommitCount: 2,
      postMergeCi: "failed",
      reverted: true,
    });
  });

  test("reads the human commits as null when they were not counted", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(evidenceOf()).toMatchObject({
      humanCommitCount: null,
      postMergeCi: null,
      reverted: false,
    });
  });

  test("throws for a stored CI result that is not a result", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.run(sql`UPDATE runs SET post_merge_ci = 'maybe'`);

    expect(() => evidenceOf()).toThrow(
      "Invalid run row run-1: postMergeCi invalid_value",
    );
  });

  test("returns undefined when the original item is gone", () => {
    addMerge("run-1", { merged: MERGED_AT });
    const [candidate] = candidates();
    db.run(sql`PRAGMA foreign_keys = OFF`);
    db.run(sql`DELETE FROM work_items`);

    expect(candidate && store().readEvidence(candidate)).toBeUndefined();
  });

  describe("the review of the pull request", () => {
    // PR を指す記録と、そのレビューの実行と、判断を足す。
    function addReview(
      reviewRunId: string,
      handoff: { outcome: string; findingCount: number },
      pullRequest: { repository: string; number: number } = {
        repository: "acme/web",
        number: 7,
      },
    ) {
      createSqliteWorkItemRepository(db).add(
        newItem(`item-${reviewRunId}`, { kind: "review" }),
      );
      createSqliteRunRepository(db).add({
        extensionRepository: null,
        extensionSha: null,
        id: reviewRunId,
        workItemId: `item-${reviewRunId}`,
        attempt: 1,
        repository: pullRequest.repository,
        branch: `review/${reviewRunId}`,
        startedAt: CREATED_AT,
      });
      const nodeId = `node-${reviewRunId}`;
      db.insert(githubPullRequests)
        .values({
          githubNodeId: nodeId,
          repositoryFullName: pullRequest.repository,
          repositoryGithubId: "repo-id",
          number: pullRequest.number,
          url: "https://github.com/acme/web/pull/7",
          trigger: "label",
          disposition: "added",
          workItemId: `item-${reviewRunId}`,
          decidedAt: CREATED_AT,
        })
        .run();
      db.insert(pullRequestReviews)
        .values({
          id: `review-${reviewRunId}`,
          githubNodeId: nodeId,
          runId: reviewRunId,
          headSha: SHA,
          viewerLogin: "someone",
          configSha: SHA,
          mode: "read_only",
          trigger: "label",
          createdAt: CREATED_AT,
        })
        .run();
      db.insert(reviewHandoffs)
        .values({
          runId: reviewRunId,
          outcome: handoff.outcome,
          findingCount: handoff.findingCount,
          decidedAt: CREATED_AT,
        })
        .run();
    }

    test("counts the findings and the hand-offs of the reviews of the pull request", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "handed_off", findingCount: 3 });
      addReview("review-b", { outcome: "handed_off", findingCount: 1 });
      addReview("review-c", { outcome: "no_findings", findingCount: 0 });

      expect(evidenceOf()).toMatchObject({
        reviewFindingCount: 4,
        reviewHandoffCount: 2,
      });
    });

    test("counts nothing for a pull request that no review read", () => {
      addMerge("run-1", { merged: MERGED_AT });

      expect(evidenceOf()).toMatchObject({
        reviewFindingCount: 0,
        reviewHandoffCount: 0,
      });
    });

    test("leaves out the reviews of another pull request", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview(
        "review-a",
        { outcome: "handed_off", findingCount: 3 },
        { repository: "acme/web", number: 8 },
      );

      expect(evidenceOf()).toMatchObject({ reviewFindingCount: 0 });
    });

    test("matches the repository without regard to case", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview(
        "review-a",
        { outcome: "handed_off", findingCount: 3 },
        { repository: "ACME/Web", number: 7 },
      );

      expect(evidenceOf()).toMatchObject({ reviewFindingCount: 3 });
    });
  });

  describe("the change requests", () => {
    function addRequest(
      id: string,
      kind: string,
      options: { started?: boolean } = {},
    ) {
      const started = options.started ?? true;
      if (started) addRevisionRun(`fix-${id}`);
      db.insert(changeRequests)
        .values({
          id,
          workItemId: "item-run-1",
          originRunId: "run-1",
          requestedAt: MERGED_AT,
          runId: started ? `fix-${id}` : null,
          withdrawnAt: null,
        })
        .run();
      db.insert(changeRequestEntries)
        .values({
          id: `entry-${id}`,
          changeRequestId: id,
          position: 0,
          kind,
          body: "Fix it",
        })
        .run();
    }

    test("counts the revision runs that a human asked for", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addRequest("a", "screen");
      addRequest("b", "screen");

      expect(evidenceOf()).toMatchObject({ changeRequestCount: 2 });
    });

    test("leaves out the requests that the factory made itself", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addRequest("a", "auto_conflict");
      addRequest("b", "review_finding");

      expect(evidenceOf()).toMatchObject({ changeRequestCount: 0 });
    });

    test("leaves out a request that did not start a run", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addRequest("a", "screen", { started: false });

      expect(evidenceOf()).toMatchObject({ changeRequestCount: 0 });
    });
  });
});

describe("latestAddedAt", () => {
  test("returns null when no audit was added", () => {
    expect(store().latestAddedAt()).toBeNull();
  });

  test("returns the time of the newest audit", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    const newer = new Date(MERGED_AT.getTime() + AUDIT_MIN_INTERVAL_MS);
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");
    addAudit("audit-2", "run-2", newer);

    expect(store().latestAddedAt()).toEqual(newer);
  });

  test("still counts an audit whose item was deleted", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    createSqliteWorkItemRepository(db).markDeleted("audit-1", MERGED_AT);

    expect(store().latestAddedAt()).toEqual(MERGED_AT);
  });
});

describe("add", () => {
  test("writes the item as a waiting investigation of the audit source", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(
      db.values(
        sql`SELECT source, status, kind FROM work_items WHERE id = 'audit-1'`,
      ),
    ).toEqual([["audit", "todo", "investigation"]]);
  });

  test("writes the pull request that the audit looks at", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(
      db.values(
        sql`SELECT work_item_id, run_id, merge_commit_sha, created_at FROM audits`,
      ),
    ).toEqual([["audit-1", "run-1", SHA, MERGED_AT.getTime()]]);
  });

  test("returns true for an audit that was added", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(addAudit("audit-1", "run-1")).toBe(true);
  });

  test("refuses a second audit of the same pull request", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");

    expect(() =>
      addAudit(
        "audit-2",
        "run-1",
        new Date(MERGED_AT.getTime() + AUDIT_MIN_INTERVAL_MS),
      ),
    ).toThrow();
  });

  test("returns false and writes nothing while an audit is not finished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect([
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + AUDIT_MIN_INTERVAL_MS),
      ),
      db.values(sql`SELECT work_item_id FROM audits`),
    ]).toEqual([false, [["audit-1"]]]);
  });

  test("returns false within the interval of the last audit, even when it was finished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");

    expect(
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + AUDIT_MIN_INTERVAL_MS - 1),
      ),
    ).toBe(false);
  });

  test("leaves no item behind when it returns false", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    addAudit("audit-2", "run-2");

    expect(
      db.values(sql`SELECT id FROM work_items WHERE id = 'audit-2'`),
    ).toEqual([]);
  });

  test("does not count a deleted audit as unfinished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    createSqliteWorkItemRepository(db).markDeleted("audit-1", MERGED_AT);

    expect(
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + AUDIT_MIN_INTERVAL_MS),
      ),
    ).toBe(true);
  });

  test("counts only audits as unfinished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    createSqliteWorkItemRepository(db).add(
      newItem("other", { kind: "investigation", source: "ui" }),
    );

    expect(addAudit("audit-1", "run-1")).toBe(true);
  });

  test("leaves no item behind when the record cannot be written", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.run(sql`DROP TABLE audits`);
    try {
      addAudit("audit-1", "run-1");
    } catch {
      // 書けなかったことは、上のテストが確かめる。ここでは、項目が残らないことだけを見る。
    }

    expect(
      db.values(sql`SELECT id FROM work_items WHERE id = 'audit-1'`),
    ).toEqual([]);
  });
});
