import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { RunChanges } from "@/server/application/ports/run-repository";
import {
  AUDIT_SAMPLE_WINDOW_MS,
  type AuditBasis,
  type AuditLimits,
} from "@/server/domain/merged-audit";
import type { PrePrFindingDecision } from "@/server/domain/pre-pr-review-fix";
import type {
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  prePrReviewFixes,
  prePrReviews,
  pullRequestReviews,
  reviewFindingHandoffs,
  reviewHandoffs,
  runs,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteMergedAuditStore } from "@/server/infrastructure/db/sqlite-merged-audit-store";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { stringifyReviewReport } from "@/server/infrastructure/review-report";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T00:00:00.000Z");
const SINCE = new Date("2026-12-04T00:00:00.000Z");
const SHA = "e".repeat(40);

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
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

// タスクと、PR を作った実行を足す。`merged` の時刻を渡すと、その時刻に PR のマージを取り込んだ履歴も足す。
function addMerge(
  id: string,
  options: {
    changes?: RunChanges;
    merged?: Date;
    item?: Partial<NewWorkItem>;
  } = {},
) {
  // 見直すのは、完了したタスクである。
  createSqliteWorkItemRepository(db).add(
    newItem(`item-${id}`, { status: "done", ...options.item }),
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

// 監査のタスクを足す。見直す PR は、実行の ID で指す。
function addAudit(
  id: string,
  runId: string,
  at: Date = MERGED_AT,
  basis: AuditBasis = "sample",
  limits: AuditLimits = { openItems: 1, dailySamples: 1 },
): boolean {
  return store().add({
    item: newItem(id, {
      kind: "investigation",
      source: "audit",
      createdAt: at,
      updatedAt: at,
    }),
    audit: {
      runId,
      mergeCommitSha: SHA,
      reason: basis === "manual" ? { basis } : { basis, limits },
    },
  });
}

// 監査のタスクを、完了にする。
function finishAudit(id: string) {
  createSqliteWorkItemRepository(db).finish(id, "todo", "done", {
    at: MERGED_AT,
    actor: "human",
    reason: "confirmed",
    runId: null,
  });
}

describe("listCandidates", () => {
  test("leaves out an item that still waits for the CI after the merge", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      item: { status: "merge_checking" },
    });

    expect(candidates()).toEqual([]);
  });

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
        productionLines: null,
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
        changes: { risk: { tier: "medium", reasons: ["test_changed"] } },
      });

      expect(risk()).toEqual({ tier: "medium", reasons: ["test_changed"] });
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
        risk: { tier: "medium", reasons: ["test_changed"] },
      });

      expect(risk()).toEqual({ tier: "medium", reasons: ["test_changed"] });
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

  describe("lines of product code", () => {
    function summary(productionLines: number | null) {
      return {
        fileCount: 1,
        addedLines: 900,
        deletedLines: 0,
        binaryFileCount: 0,
        productionLines,
        flags: [],
      };
    }

    function lines() {
      return candidates()[0]?.productionLines;
    }

    test("reads the lines that the run recorded", () => {
      addMerge("run-1", {
        merged: MERGED_AT,
        changes: { changeSummary: summary(320) },
      });

      expect(lines()).toBe(320);
    });

    test("takes the most lines among the run and its revision runs", () => {
      addMerge("run-1", {
        merged: MERGED_AT,
        changes: { changeSummary: summary(280) },
      });
      addRevisionRun("run-2", { changeSummary: summary(310) });
      addRevisionRun("run-3", { changeSummary: summary(300) });

      expect(lines()).toBe(310);
    });

    test("has no lines when the summary was made before they were counted", () => {
      addMerge("run-1", {
        merged: MERGED_AT,
        changes: { changeSummary: summary(null) },
      });

      expect(lines()).toBeNull();
    });

    test("has no lines when the stored summary cannot be read", () => {
      addMerge("run-1", { merged: MERGED_AT });
      db.run(sql`UPDATE runs SET change_summary = 'broken' WHERE id = 'run-1'`);

      expect(lines()).toBeNull();
    });
  });
});

describe("findAudited", () => {
  test("gives the pull request that the audit reviews and the item that made it", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(store().findAudited("audit-1")).toEqual({
      workItemId: "item-run-1",
      pullRequest: {
        repository: "acme/web",
        number: 7,
        url: "https://github.com/acme/web/pull/7",
      },
    });
  });

  test("gives no pull request when its URL was never read", () => {
    addMerge("run-1", { merged: MERGED_AT, changes: { prUrl: null } });
    addAudit("audit-1", "run-1");

    expect(store().findAudited("audit-1")).toEqual({
      workItemId: "item-run-1",
      pullRequest: null,
    });
  });

  test("gives nothing for an item that is not an audit", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(store().findAudited("item-run-1")).toBeUndefined();
  });
});

describe("findAuditedMergeCommit", () => {
  test("gives the merge commit that the audit reviews, and nothing for another item", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect([
      store().findAuditedMergeCommit("audit-1"),
      store().findAuditedMergeCommit("item-run-1"),
    ]).toEqual([SHA, undefined]);
  });
});

describe("findCandidate", () => {
  function find(runId = "run-1") {
    return store().findCandidate(runId);
  }

  test("returns a merged pull request with the facts that the audit needs", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(find()).toEqual({
      kind: "candidate",
      candidate: {
        runId: "run-1",
        workItemId: "item-run-1",
        repository: "acme/web",
        prNumber: 7,
        prUrl: "https://github.com/acme/web/pull/7",
        mergeCommitSha: SHA,
        mergedAt: MERGED_AT,
        risk: null,
        productionLines: null,
      },
    });
  });

  test("returns a merge that is older than the window of the automatic audit", () => {
    addMerge("run-1", { merged: new Date("2020-01-01T00:00:00.000Z") });

    expect(find().kind).toBe("candidate");
  });

  test("takes the highest risk among the run and its revision runs", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      changes: { risk: { tier: "low", reasons: [] } },
    });
    addRevisionRun("run-2", {
      risk: { tier: "high", reasons: ["migrations"] },
    });
    const found = find();

    expect(
      found.kind === "candidate" ? found.candidate.risk : undefined,
    ).toEqual({ tier: "high", reasons: ["migrations"] });
  });

  test("returns a pull request whose item was deleted", () => {
    addMerge("run-1", { merged: MERGED_AT });
    createSqliteWorkItemRepository(db).markDeleted("item-run-1", MERGED_AT);

    expect(find().kind).toBe("candidate");
  });

  test("says the pull request is not merged for an unknown run", () => {
    expect(find("nope")).toEqual({ kind: "not_merged" });
  });

  test("says the pull request is not merged without a merge history", () => {
    addMerge("run-1");

    expect(find()).toEqual({ kind: "not_merged" });
  });

  test("says the pull request is not merged for an item that waits for the CI", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      item: { status: "merge_checking" },
    });

    expect(find()).toEqual({ kind: "not_merged" });
  });

  test("says the pull request is not merged for a run without a merge commit", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ mergeCommitSha: null }).run();

    expect(find()).toEqual({ kind: "not_merged" });
  });

  test("says the pull request is not merged for a run without a pull request number", () => {
    addMerge("run-1", { merged: MERGED_AT });
    db.update(runs).set({ prNumber: null }).run();

    expect(find()).toEqual({ kind: "not_merged" });
  });

  test("says the pull request is audited, with the audit item", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(find()).toEqual({ kind: "audited", workItemId: "audit-1" });
  });

  test("says the pull request is audited when its audit is deleted but not purged", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    createSqliteWorkItemRepository(db).markDeleted("audit-1", MERGED_AT);

    expect(find()).toEqual({ kind: "audited", workItemId: "audit-1" });
  });

  test("returns the pull request again once its audit is gone", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    db.run(sql`DELETE FROM audits`);

    expect(find().kind).toBe("candidate");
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

  test("reads the human commits and the CI of the run", () => {
    addMerge("run-1", {
      merged: MERGED_AT,
      changes: { humanCommitCount: 2 },
    });
    db.update(runs).set({ postMergeCi: "failed" }).run();

    expect(evidenceOf()).toMatchObject({
      humanCommitCount: 2,
      postMergeCi: "failed",
    });
  });

  test("reads the human commits as null when they were not counted", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(evidenceOf()).toMatchObject({
      humanCommitCount: null,
      postMergeCi: null,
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
          // 作業のフォルダの中だけを読んだと言える、読んだ場所の確かめ。
          readsStarted: 1,
          readsAudited: 1,
          readsMatched: 1,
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

    function reviewFinding(
      overrides: Partial<ReviewFinding> = {},
    ): ReviewFinding {
      return {
        path: "src/a.ts",
        line: 12,
        label: "must",
        depth: null,
        aspect: null,
        title: "Missing null check",
        body: "The value can be null.",
        checked: [],
        ...overrides,
      };
    }

    // レビューの実行に、報告を書く。
    function writeReport(
      reviewRunId: string,
      findings: readonly ReviewFinding[],
    ) {
      const report: ReviewReport = {
        outcome: "reviewed",
        stopReason: null,
        summary: "Summary",
        findings,
        unverified: [],
        checked: [],
        ciFailed: false,
        aspects: null,
        headSha: SHA,
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
      };
      db.update(runs)
        .set({ reviewReport: stringifyReviewReport(report) })
        .where(eq(runs.id, reviewRunId))
        .run();
    }

    // 渡した指摘の依頼の中身を足す。`reply` を渡すと、修正の実行の答えも書く。
    function addHandedFinding(
      reviewRunId: string,
      findingIndex: number,
      reply: { kind: string; body: string } | null,
    ) {
      const requestId = `request-${reviewRunId}-${findingIndex}`;
      db.insert(changeRequests)
        .values({
          id: requestId,
          workItemId: "item-run-1",
          originRunId: "run-1",
          requestedAt: MERGED_AT,
        })
        .run();
      db.insert(changeRequestEntries)
        .values({
          id: `entry-${requestId}`,
          changeRequestId: requestId,
          position: 0,
          kind: "review_finding",
          body: "Finding",
          ...(reply === null
            ? {}
            : {
                replyKind: reply.kind,
                replyBody: reply.body,
                repliedAt: MERGED_AT,
              }),
        })
        .run();
      db.insert(reviewFindingHandoffs)
        .values({
          entryId: `entry-${requestId}`,
          reviewRunId,
          findingIndex,
          reviewedHeadSha: SHA,
          label: "must",
          depth: null,
          title: "Finding",
        })
        .run();
    }

    function findingsOf() {
      return evidenceOf()?.reviewFindings;
    }

    test("reads the content of the findings of a review report", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "no_findings", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);

      expect(findingsOf()).toMatchObject([
        {
          review: "pull_request",
          round: 1,
          index: 0,
          label: "must",
          depth: null,
          path: "src/a.ts",
          line: 12,
          title: "Missing null check",
          body: "The value can be null.",
        },
      ]);
    });

    test("numbers the reviews of the pull request from the oldest", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "minor_only", findingCount: 1 });
      addReview("review-b", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-a", [reviewFinding({ title: "first" })]);
      writeReport("review-b", [reviewFinding({ title: "second" })]);

      expect(findingsOf()?.map((entry) => [entry.round, entry.title])).toEqual([
        [1, "first"],
        [2, "second"],
      ]);
    });

    test("counts the rounds of the reviews that have a report only", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "no_findings", findingCount: 0 });
      addReview("review-b", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-b", [reviewFinding()]);

      expect(findingsOf()?.map((entry) => entry.round)).toEqual([1]);
    });

    test("does not count a report that cannot be read as a round", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "no_findings", findingCount: 0 });
      db.update(runs)
        .set({ reviewReport: "{not json" })
        .where(eq(runs.id, "review-a"))
        .run();
      addReview("review-b", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-b", [reviewFinding()]);

      expect(findingsOf()?.map((entry) => entry.round)).toEqual([1]);
    });

    // 作業のフォルダの外を読んだことを、レビューの記録に書く。
    function readOutside(reviewRunId: string) {
      db.update(pullRequestReviews)
        .set({ readsOutside: 1 })
        .where(eq(pullRequestReviews.runId, reviewRunId))
        .run();
    }

    test("does not read the findings of a read-only review that read outside the work folder", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "untrusted_chain", findingCount: 1 });
      writeReport("review-a", [reviewFinding({ title: "held" })]);
      readOutside("review-a");
      addReview("review-b", { outcome: "untrusted_chain", findingCount: 1 });
      writeReport("review-b", [reviewFinding({ title: "posted" })]);

      expect(findingsOf()?.map((entry) => [entry.round, entry.title])).toEqual([
        [2, "posted"],
      ]);
    });

    test("counts the reports that were withheld because of the reads", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "untrusted_chain", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);
      readOutside("review-a");

      expect(evidenceOf()).toMatchObject({ withheldReviewReportCount: 1 });
    });

    test("keeps the position of a finding in its report", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "minor_only", findingCount: 2 });
      writeReport("review-a", [
        reviewFinding({ title: "first" }),
        reviewFinding({ title: "second" }),
      ]);

      expect(findingsOf()?.map((entry) => entry.index)).toEqual([0, 1]);
    });

    test("reads a finding that is about the whole pull request", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-a", [reviewFinding({ path: null, line: null })]);

      expect(findingsOf()).toMatchObject([{ path: null, line: null }]);
    });

    test("reads no findings from a review without a report", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "no_findings", findingCount: 0 });

      expect(findingsOf()).toEqual([]);
    });

    test("counts a report that cannot be read", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "no_findings", findingCount: 0 });
      db.update(runs)
        .set({ reviewReport: "{not json" })
        .where(eq(runs.id, "review-a"))
        .run();

      expect(evidenceOf()).toMatchObject({
        reviewFindings: [],
        unreadableReviewReportCount: 1,
      });
    });

    test("counts no unreadable report when every report can be read", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);

      expect(evidenceOf()).toMatchObject({ unreadableReviewReportCount: 0 });
    });

    test("leaves out the findings of the reviews of another pull request", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview(
        "review-a",
        { outcome: "handed_off", findingCount: 1 },
        { repository: "acme/web", number: 8 },
      );
      writeReport("review-a", [reviewFinding()]);

      expect(findingsOf()).toEqual([]);
    });

    test("matches the repository of the findings without regard to case", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview(
        "review-a",
        { outcome: "minor_only", findingCount: 1 },
        { repository: "ACME/Web", number: 7 },
      );
      writeReport("review-a", [reviewFinding()]);

      expect(findingsOf()).toHaveLength(1);
    });

    test("says that a finding was handed off, without a reply when none is recorded", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "handed_off", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);
      addHandedFinding("review-a", 0, null);

      expect(findingsOf()).toMatchObject([
        { handling: { kind: "handed_off", reply: null } },
      ]);
    });

    test("reads the reply of the fix run to a handed-off finding", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "handed_off", findingCount: 2 });
      writeReport("review-a", [reviewFinding(), reviewFinding()]);
      addHandedFinding("review-a", 1, { kind: "decline", body: "Not a bug" });

      expect(findingsOf()?.map((entry) => entry.handling)).toEqual([
        { kind: "handed_off", reply: null },
        { kind: "handed_off", reply: { kind: "decline", body: "Not a bug" } },
      ]);
    });

    test("says why a finding was not handed off", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);

      expect(findingsOf()).toMatchObject([
        { handling: { kind: "not_handed_off", reason: "minor_only" } },
      ]);
    });

    test("says that the handling is not recorded when the review has no judgement", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "minor_only", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);
      db.delete(reviewHandoffs).run();

      expect(findingsOf()).toMatchObject([
        { handling: { kind: "unrecorded" } },
      ]);
    });

    test("fails with the run of the row when the judgement is not a known value", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addReview("review-a", { outcome: "bogus", findingCount: 1 });
      writeReport("review-a", [reviewFinding()]);

      expect(() => evidenceOf()).toThrow(
        "Invalid review handoff row review-a: outcome invalid_value",
      );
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

  describe("the review before the pull request", () => {
    const HEAD_A = "a".repeat(40);
    const HEAD_B = "b".repeat(40);
    const T0 = new Date("2026-12-02T00:00:00.000Z");
    const T1 = new Date("2026-12-02T01:00:00.000Z");

    function finding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
      return {
        path: "src/a.ts",
        line: 12,
        label: "must",
        depth: null,
        aspect: null,
        title: "Missing null check",
        body: "The value can be null.",
        checked: [],
        ...overrides,
      };
    }

    function reportOf(findings: readonly ReviewFinding[]): ReviewReport {
      return {
        outcome: "reviewed",
        stopReason: null,
        summary: "Summary",
        findings,
        unverified: [],
        checked: [],
        ciFailed: false,
        aspects: null,
        headSha: HEAD_A,
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
      };
    }

    // PR 前のレビューの記録を足す。報告を渡すとレビューした行に、渡さなければ見送りの行にする。
    function addPrePrReview(
      runId: string,
      options: {
        headSha?: string;
        findings?: readonly ReviewFinding[];
        createdAt?: Date;
      } = {},
    ) {
      const base = {
        runId,
        headSha: options.headSha ?? HEAD_A,
        costUsd: 0,
        activeMs: 0,
        outsideReadCount: 0,
        forcedReason: null,
        createdAt: options.createdAt ?? T0,
      };
      createSqlitePrePrReviewRepository(db).record(
        options.findings === undefined
          ? { ...base, outcome: "skipped", reason: "empty_diff", report: null }
          : {
              ...base,
              outcome: "reviewed",
              reason: null,
              report: reportOf(options.findings),
            },
      );
    }

    function addFix(
      runId: string,
      findings: readonly PrePrFindingDecision[],
      headSha = HEAD_A,
    ) {
      createSqlitePrePrReviewRepository(db).finishFix({
        runId,
        headSha,
        createdAt: T0,
        state: "finished",
        findings,
        costUsd: 0.1,
        activeMs: 10,
        outcome: "not_fixed",
        reason: "budget_cap",
        fixedHeadSha: null,
      });
    }

    function prePrOf(runId = "run-1") {
      const evidence = evidenceOf(runId);
      return {
        reviews: evidence?.prePrReviews,
        findings: evidence?.reviewFindings.filter(
          (one) => one.review === "pre_pr",
        ),
      };
    }

    test("reads no review before the pull request when none was recorded", () => {
      addMerge("run-1", { merged: MERGED_AT });

      expect(prePrOf()).toEqual({ reviews: [], findings: [] });
    });

    test("reads the finding of the review with the handling of its fix", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1", { findings: [finding()] });
      addFix("run-1", [{ status: "declined", reply: "It cannot be null." }]);

      expect(prePrOf().findings).toEqual([
        {
          review: "pre_pr",
          round: 1,
          rounds: 1,
          index: 0,
          label: "must",
          depth: null,
          aspect: null,
          path: "src/a.ts",
          line: 12,
          title: "Missing null check",
          body: "The value can be null.",
          handling: { kind: "declined", reply: "It cannot be null." },
        },
      ]);
    });

    test("reads the result of the review", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1", { findings: [finding()] });
      addFix("run-1", [{ status: "unfixed" }]);

      expect(prePrOf().reviews).toEqual([
        {
          outcome: "reviewed",
          countable: true,
          handlings: [{ kind: "unfixed", reason: "budget_cap" }],
        },
      ]);
    });

    test("says there is no fix record for a review without one", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1", { findings: [finding()] });

      expect(prePrOf().findings?.map((one) => one.handling)).toEqual([
        { kind: "no_fix_record" },
      ]);
    });

    test("reads a review that was not done, with its reason", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1");

      expect(prePrOf().reviews).toEqual([
        { outcome: "skipped", reason: "empty_diff" },
      ]);
    });

    test("does not let a fix record that cannot be read look like a decision", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1", { findings: [finding()] });
      db.insert(prePrReviewFixes)
        .values({
          runId: "run-1",
          headSha: HEAD_A,
          state: "finished",
          outcome: "not_fixed",
          reason: null,
          fixedHeadSha: null,
          findings: "not json",
          costUsd: 0,
          activeMs: 0,
          createdAt: T0,
        })
        .run();

      expect(prePrOf().findings?.map((one) => one.handling)).toEqual([
        { kind: "fix_unreadable" },
      ]);
    });

    test("says that the record of a review cannot be read", () => {
      addMerge("run-1", { merged: MERGED_AT });
      db.insert(prePrReviews)
        .values({
          runId: "run-1",
          headSha: HEAD_A,
          outcome: "reviewed",
          reason: null,
          report: "not json",
          costUsd: 0,
          activeMs: 0,
          outsideReadCount: 0,
          forcedReason: null,
          createdAt: T0,
        })
        .run();

      expect(prePrOf().reviews).toEqual([
        { outcome: "failed", reason: "unreadable_record" },
      ]);
    });

    test("numbers the reviews of several commits of the run from the oldest", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1", {
        headSha: HEAD_B,
        findings: [finding({ title: "second" })],
        createdAt: T1,
      });
      addPrePrReview("run-1", {
        headSha: HEAD_A,
        findings: [finding({ title: "first" })],
        createdAt: T0,
      });

      expect(
        prePrOf().findings?.map((one) => [one.title, one.round, one.rounds]),
      ).toEqual([
        ["first", 1, 2],
        ["second", 2, 2],
      ]);
    });

    test("takes the fix of the commit that was reviewed", () => {
      addMerge("run-1", { merged: MERGED_AT });
      addPrePrReview("run-1", { headSha: HEAD_A, findings: [finding()] });
      addPrePrReview("run-1", {
        headSha: HEAD_B,
        findings: [finding()],
        createdAt: T1,
      });
      addFix("run-1", [{ status: "fixed", reply: "ok" }], HEAD_B);

      expect(prePrOf().findings?.map((one) => one.handling.kind)).toEqual([
        "no_fix_record",
        "fixed",
      ]);
    });

    describe("a run that continued a stopped run", () => {
      // 作業のフォルダを持つ連なりの最初の実行。PR を作った実行(run-1)が続ける。
      function addStoppedRun(id: string) {
        createSqliteRunRepository(db).add({
          extensionRepository: null,
          extensionSha: null,
          id,
          workItemId: "item-run-1",
          attempt: 0,
          repository: "acme/web",
          branch: "feature/afk-run-1",
          startedAt: CREATED_AT,
        });
      }

      function continueFrom(owner: string, runId: string) {
        db.update(runs)
          .set({ continuesRunId: owner })
          .where(eq(runs.id, runId))
          .run();
      }

      test("includes the review of the run that it continued", () => {
        addMerge("run-1", { merged: MERGED_AT });
        addStoppedRun("run-0");
        continueFrom("run-0", "run-1");
        addPrePrReview("run-0", {
          findings: [finding({ title: "earlier" })],
          createdAt: T0,
        });
        addPrePrReview("run-1", {
          headSha: HEAD_B,
          findings: [finding({ title: "later" })],
          createdAt: T1,
        });

        expect(
          prePrOf().findings?.map((one) => [one.title, one.round, one.rounds]),
        ).toEqual([
          ["earlier", 1, 2],
          ["later", 2, 2],
        ]);
      });

      test("includes the review of another run that continued the same run", () => {
        addMerge("run-1", { merged: MERGED_AT });
        addStoppedRun("run-0");
        addStoppedRun("run-0b");
        continueFrom("run-0", "run-1");
        continueFrom("run-0", "run-0b");
        addPrePrReview("run-0b", { findings: [finding()] });

        expect(prePrOf().findings).toHaveLength(1);
      });

      test("leaves out the reviews of a run of another chain", () => {
        addMerge("run-1", { merged: MERGED_AT });
        addMerge("run-2", { merged: MERGED_AT });
        addPrePrReview("run-2", { findings: [finding()] });

        expect(prePrOf("run-1").findings).toEqual([]);
      });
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

describe("countSampledAfter", () => {
  // 抜き取りを足した時刻(MERGED_AT)の、直前。
  const BEFORE = MERGED_AT.getTime() - 1;

  test("returns 0 when no audit was added", () => {
    expect(store().countSampledAfter(BEFORE)).toBe(0);
  });

  test("counts the samples that were added after the time", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    const newer = new Date(MERGED_AT.getTime() + AUDIT_SAMPLE_WINDOW_MS);
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");
    addAudit("audit-2", "run-2", newer);

    expect(
      [BEFORE, MERGED_AT.getTime(), newer.getTime()].map((sinceMs) =>
        store().countSampledAfter(sinceMs),
      ),
    ).toEqual([2, 1, 0]);
  });

  test("leaves out an audit that was added for its high risk", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");
    addAudit(
      "audit-2",
      "run-2",
      new Date(MERGED_AT.getTime() + 1),
      "high_risk",
    );

    expect(store().countSampledAfter(BEFORE)).toBe(1);
  });

  test("returns 0 when only high risk audits were added", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1", MERGED_AT, "high_risk");

    expect(store().countSampledAfter(BEFORE)).toBe(0);
  });

  test("still counts an audit whose item was deleted", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    createSqliteWorkItemRepository(db).markDeleted("audit-1", MERGED_AT);

    expect(store().countSampledAfter(BEFORE)).toBe(1);
  });

  test("counts a row from before the basis was recorded as a sample", () => {
    addMerge("run-1", { merged: MERGED_AT });
    createSqliteWorkItemRepository(db).add(
      newItem("audit-1", { kind: "investigation", source: "audit" }),
    );
    db.run(
      sql`INSERT INTO audits (work_item_id, run_id, merge_commit_sha, created_at) VALUES ('audit-1', 'run-1', ${SHA}, ${MERGED_AT.getTime()})`,
    );

    expect(store().countSampledAfter(BEFORE)).toBe(1);
  });

  test("throws with the id of a row whose basis is not listed", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    db.run(sql`UPDATE audits SET basis = 'daily'`);

    expect(() => store().countSampledAfter(BEFORE)).toThrow(
      "Invalid audit row audit-1: basis invalid_value",
    );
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

  test("writes the basis of the audit", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1", MERGED_AT, "high_risk");

    expect(db.values(sql`SELECT basis FROM audits`)).toEqual([["high_risk"]]);
  });

  test("adds a high risk audit within the interval of the last sample", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");

    expect(
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + 1),
        "high_risk",
      ),
    ).toBe(true);
  });

  test("does not count a high risk audit as the last sample", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1", MERGED_AT, "high_risk");
    finishAudit("audit-1");

    expect(
      addAudit("audit-2", "run-2", new Date(MERGED_AT.getTime() + 1)),
    ).toBe(true);
  });

  test("returns false for a high risk audit while an audit is not finished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + 1),
        "high_risk",
      ),
    ).toBe(false);
  });

  test("returns true for an audit that was added", () => {
    addMerge("run-1", { merged: MERGED_AT });

    expect(addAudit("audit-1", "run-1")).toBe(true);
  });

  test("returns false for a second audit of the same pull request", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");

    expect(
      addAudit(
        "audit-2",
        "run-1",
        new Date(MERGED_AT.getTime() + AUDIT_SAMPLE_WINDOW_MS),
      ),
    ).toBe(false);
  });

  test("writes nothing for a second audit of the same pull request", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    addAudit("audit-2", "run-1", MERGED_AT, "manual");

    expect(
      db.values(sql`SELECT id FROM work_items WHERE id = 'audit-2'`),
    ).toEqual([]);
  });

  test("adds a manual audit while an audit is not finished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect(
      addAudit("audit-2", "run-2", new Date(MERGED_AT.getTime() + 1), "manual"),
    ).toBe(true);
  });

  test("adds a manual audit within the interval of the last sample", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");

    expect(
      addAudit("audit-2", "run-2", new Date(MERGED_AT.getTime() + 1), "manual"),
    ).toBe(true);
  });

  test("does not count a manual audit as the last sample", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1", MERGED_AT, "manual");
    finishAudit("audit-1");

    expect(
      addAudit("audit-2", "run-2", new Date(MERGED_AT.getTime() + 1)),
    ).toBe(true);
  });

  test("counts an unfinished manual audit for a sample", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1", MERGED_AT, "manual");

    expect(
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + AUDIT_SAMPLE_WINDOW_MS),
      ),
    ).toBe(false);
  });

  test("returns false and writes nothing while an audit is not finished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");

    expect([
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + AUDIT_SAMPLE_WINDOW_MS),
      ),
      db.values(sql`SELECT work_item_id FROM audits`),
    ]).toEqual([false, [["audit-1"]]]);
  });

  test("returns false for a sample within the interval of the last sample, even when it was finished", () => {
    addMerge("run-1", { merged: MERGED_AT });
    addMerge("run-2", { merged: MERGED_AT });
    addAudit("audit-1", "run-1");
    finishAudit("audit-1");

    expect(
      addAudit(
        "audit-2",
        "run-2",
        new Date(MERGED_AT.getTime() + AUDIT_SAMPLE_WINDOW_MS - 1),
      ),
    ).toBe(false);
  });

  test("adds samples and unfinished audits up to limits that were raised, and no more", () => {
    for (const n of [1, 2, 3]) addMerge(`run-${n}`, { merged: MERGED_AT });
    const limits = { openItems: 5, dailySamples: 2 };

    expect(
      [1, 2, 3].map((n) =>
        addAudit(`audit-${n}`, `run-${n}`, MERGED_AT, "sample", limits),
      ),
    ).toEqual([true, true, false]);
  });

  test("adds no high risk audit past a raised limit of the unfinished audits", () => {
    for (const n of [1, 2, 3]) addMerge(`run-${n}`, { merged: MERGED_AT });
    const limits = { openItems: 2, dailySamples: 1 };

    expect(
      [1, 2, 3].map((n) =>
        addAudit(`audit-${n}`, `run-${n}`, MERGED_AT, "high_risk", limits),
      ),
    ).toEqual([true, true, false]);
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
        new Date(MERGED_AT.getTime() + AUDIT_SAMPLE_WINDOW_MS),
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
      // 書けなかったことは、上のテストが確かめる。ここでは、タスクが残らないことだけを見る。
    }

    expect(
      db.values(sql`SELECT id FROM work_items WHERE id = 'audit-1'`),
    ).toEqual([]);
  });
});
