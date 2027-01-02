import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { RunChanges } from "@/server/application/ports/run-repository";
import { GATE_DOCUMENTS } from "@/server/domain/gate-document";
import {
  computeSeriesMetrics,
  type MetricsInput,
  type MetricsPeriod,
} from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { WorkItemKind } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  audits,
  changeRequestEntries,
  changeRequests,
  designRedos,
  githubPullRequests,
  prePrReviews,
  pullRequestReviews,
  requirementsRedos,
  reviewFindingHandoffs,
  runApiCalls,
  runLaunches,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteReviewReaderRepository } from "@/server/infrastructure/db/sqlite-review-reader-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteServerStartStore } from "@/server/infrastructure/db/sqlite-server-start-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const DAY_MS = 24 * 60 * 60 * 1000;
const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const INSIDE = new Date("2026-12-03T00:00:00.000Z");
const LATER = new Date("2026-12-04T00:00:00.000Z");
const PERIOD: MetricsPeriod = {
  since: new Date("2026-12-02T00:00:00.000Z"),
  until: new Date("2026-12-05T00:00:00.000Z"),
};
const DAYS: readonly MetricsPeriod[] = [1, 2, 3].map((day) => ({
  since: new Date(CREATED_AT.getTime() + day * DAY_MS),
  until: new Date(CREATED_AT.getTime() + (day + 1) * DAY_MS),
}));

const SHOP = "shop";
const BLOG = "blog";
const GONE = "gone";
const WEB = "acme/web";
const API = "acme/api";

let db: AppDatabase;

// `gone` は、消したプロダクトである。どのリポジトリも登録しないので、絞れれば、登録を外したリポジトリでも絞れる。
function openWithProducts(): AppDatabase {
  const opened = openTestDatabase();
  const products = createSqliteProductRepository(opened, {
    clock: systemClock,
    entry: "api",
  });
  for (const id of [SHOP, BLOG, GONE]) {
    products.add({
      id,
      name: id,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  }
  products.markDeleted(GONE, CREATED_AT);
  return opened;
}

beforeEach(() => {
  db = openWithProducts();
});

afterEach(() => {
  db.$client.close();
});

function addItem(
  id: string,
  productId: string | null,
  kind: WorkItemKind = "feature",
) {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind,
    description: "",
    productId,
    repository: null,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
}

function addRun(
  id: string,
  workItemId: string,
  run: {
    readonly repository: string;
    readonly attempt?: number;
    readonly startedAt?: Date;
  },
  changes: RunChanges = {},
) {
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: run.attempt ?? 1,
    repository: run.repository,
    branch: `feature/${id}`,
    startedAt: run.startedAt ?? INSIDE,
  });
  runs.update(id, changes);
}

function addChange(
  workItemId: string,
  runId: string | null,
  to: string,
  reason: string,
  at: Date = LATER,
) {
  db.insert(workItemStatusChanges)
    .values({
      workItemId,
      runId,
      fromStatus: "running",
      toStatus: to,
      changedAt: at,
      reason,
      actor: "factory",
    })
    .run();
}

function reviewReport(headSha: string): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "ok",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

// 記録の組。プロダクトとリポジトリの組ごとに1つ足し、費用などの値を、番号で見分けられるようにする。
type Group = {
  readonly index: number;
  readonly productId: string | null;
  readonly repository: string;
};

const GROUPS: readonly Group[] = [
  { index: 1, productId: SHOP, repository: WEB },
  { index: 2, productId: SHOP, repository: API },
  { index: 3, productId: BLOG, repository: WEB },
  { index: 4, productId: null, repository: API },
  { index: 5, productId: GONE, repository: WEB },
];

// 実装のタスク。文書のやり直し、PR、差し戻し、やり直しの記録を持つ。
function addWork({ index, productId, repository }: Group, headSha: string) {
  const item = `item-${index}`;
  const run = `run-${index}`;
  addItem(item, productId);
  addRun(`before-${index}`, item, { repository }, { costUsd: index });
  addRun(
    run,
    item,
    { repository, attempt: 2 },
    {
      result: "succeeded",
      prNumber: index,
      pushedSha: headSha,
      costUsd: index * 10,
      activeMs: index,
    },
  );
  addRun(
    `fix-${index}`,
    item,
    { repository, attempt: 3 },
    { costUsd: index * 100 },
  );
  const redo = {
    runId: run,
    previousRunId: `before-${index}`,
    note: "n",
    createdAt: INSIDE,
  };
  db.insert(requirementsRedos).values(redo).run();
  db.insert(designRedos).values(redo).run();
  addChange(item, run, "paused", "stopped");
  addChange(item, run, "paused", GATE_DOCUMENTS.requirements.written);
  addChange(item, run, "paused", GATE_DOCUMENTS.design.written);
  addChange(item, run, "in_review", "pr_created");
  addChange(item, run, "done", "pr_merged");
  addChange(item, run, "canceled", "pr_closed");
  addChange(item, null, "todo", "retry");
  addItem(`bug-${index}`, productId, "bug");
  db.update(workItems)
    .set({ causedByWorkItemId: item })
    .where(eq(workItems.id, `bug-${index}`))
    .run();
}

// PR の前と後のレビューと、後のレビューから渡した指摘。
function addReviews({ index, productId, repository }: Group, headSha: string) {
  const report = reviewReport(headSha);
  db.insert(prePrReviews)
    .values({
      runId: `run-${index}`,
      headSha,
      outcome: "reviewed",
      reason: null,
      report: JSON.stringify(report),
      costUsd: index,
      activeMs: 0,
      outsideReadCount: 0,
      createdAt: INSIDE,
    })
    .run();
  createSqliteReviewReaderRepository(db).saveCoordination(
    { runId: `run-${index}`, headSha },
    {
      coordination: { outcome: "finished", merged: [], dropped: [] },
      costUsd: 0,
      activeMs: 0,
    },
  );
  addItem(`review-${index}`, productId, "review");
  addRun(
    `post-${index}`,
    `review-${index}`,
    { repository },
    {
      result: "succeeded",
      costUsd: index * 1000,
      reviewReport: report,
    },
  );
  db.insert(githubPullRequests)
    .values({
      githubNodeId: `node-${index}`,
      repositoryFullName: repository,
      repositoryGithubId: repository,
      number: index,
      url: `https://github.com/${repository}/pull/${index}`,
      trigger: "label",
      disposition: "added",
      workItemId: `review-${index}`,
      decidedAt: CREATED_AT,
    })
    .run();
  db.insert(pullRequestReviews)
    .values({
      id: `pr-review-${index}`,
      githubNodeId: `node-${index}`,
      runId: `post-${index}`,
      headSha,
      viewerLogin: "viewer",
      configSha: "c".repeat(40),
      mode: "read_only",
      trigger: "label",
      createdAt: INSIDE,
    })
    .run();
  db.insert(changeRequests)
    .values({
      id: `request-${index}`,
      workItemId: `item-${index}`,
      originRunId: `run-${index}`,
      requestedAt: INSIDE,
      runId: `fix-${index}`,
    })
    .run();
  db.insert(changeRequestEntries)
    .values({
      id: `entry-${index}`,
      changeRequestId: `request-${index}`,
      position: 0,
      kind: "review_finding",
      body: "Fix it.",
    })
    .run();
  db.insert(reviewFindingHandoffs)
    .values({
      entryId: `entry-${index}`,
      reviewRunId: `post-${index}`,
      findingIndex: 0,
      reviewedHeadSha: headSha,
      label: "must",
      depth: null,
      title: "t",
    })
    .run();
}

// 監査の報告と、モデルの呼び出し。
function addAuditAndCalls({ index, productId, repository }: Group) {
  addItem(`audit-${index}`, productId, "investigation");
  db.insert(audits)
    .values({
      workItemId: `audit-${index}`,
      runId: `run-${index}`,
      mergeCommitSha: "a".repeat(40),
      createdAt: INSIDE,
    })
    .run();
  addRun(
    `audit-run-${index}`,
    `audit-${index}`,
    { repository },
    {
      finishedAt: INSIDE,
      result: "succeeded",
      report: {
        overview: null,
        conclusion: "ok",
        confidence: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: false,
        truncated: false,
      },
    },
  );
  db.insert(runLaunches)
    .values({
      runId: `run-${index}`,
      label: "implementation",
      claudeCodeVersion: null,
      initializedAt: INSIDE,
      telemetryKey: `key-${index}`,
    })
    .run();
  db.insert(runApiCalls)
    .values({
      runId: `run-${index}`,
      launchKey: `key-${index}`,
      sequence: index,
      kind: "request",
      occurredAt: INSIDE,
      model: `model-${index}`,
      effort: null,
      costUsdMicros: index,
    })
    .run();
}

function addGroup(group: Group) {
  const headSha = String(group.index).repeat(40);
  addWork(group, headSha);
  addReviews(group, headSha);
  addAuditAndCalls(group);
}

// プロダクトにもリポジトリにも結び付かない記録。
function addFailures() {
  createSqliteInternalErrorStore(db).add({
    at: INSIDE,
    source: "github",
    kind: "gh_network",
  });
  createSqliteServerStartStore(db).add({
    startedAt: INSIDE,
    pid: 1,
    reason: "unexpected",
  });
}

function read(scope?: MetricsScope): MetricsInput {
  return createSqliteMetricsSource(db).read(PERIOD, scope);
}

// タスクの番号は、足した順で決まり、組を抜くと変わるので、比べる前に外す。
function withoutNumbers(input: MetricsInput) {
  return {
    ...input,
    startedRuns: input.startedRuns.map(({ workItem, ...run }) => ({
      ...run,
      workItemId: workItem?.id,
    })),
  };
}

// 組だけを足した、別の DB から読んだもの。
function readOnly(groups: readonly Group[]) {
  const whole = db;
  db = openWithProducts();
  try {
    groups.forEach(addGroup);
    addFailures();
    return withoutNumbers(read());
  } finally {
    db.$client.close();
    db = whole;
  }
}

describe("the metrics in a scope", () => {
  const SCOPES: readonly [string, MetricsScope, readonly number[]][] = [
    ["nothing chosen", {}, [1, 2, 3, 4, 5]],
    ["a product", { productId: SHOP }, [1, 2]],
    ["a repository", { repository: WEB }, [1, 3, 5]],
    ["both", { productId: SHOP, repository: WEB }, [1]],
    ["no product, with the deleted ones", { productId: null }, [4, 5]],
    ["no product and a repository", { productId: null, repository: API }, [4]],
    ["a deleted product", { productId: GONE }, []],
    ["a repository without records", { repository: "acme/none" }, []],
    ["another case of the name", { repository: "Acme/Web" }, []],
  ];

  test("the records of one group reach every number", () => {
    addGroup({ index: 1, productId: SHOP, repository: WEB });

    const input = read();

    expect({
      pullRequests: input.pullRequests.map((pr) => [
        pr.outcome,
        pr.hasLaterDefect,
        pr.reviewedAt,
        pr.findingRevisionCount,
      ]),
      startedRuns: input.startedRuns.length,
      retryCount: input.retryCount,
      mergedItemRuns: input.mergedItemRuns.length,
      reviews: input.reviews.length,
      handedOffFindings: input.handedOffFindings.length,
      spending: input.spending.length,
      records: input.prePrReviews.records.length,
      atPullRequests: input.prePrReviews.atPullRequests.length,
      pairs: input.prePrReviews.pairs.length,
      launches: input.modelCalls.launches,
      models: input.modelCalls.models.length,
      sendBacks: input.sendBacks,
      auditAspects: input.auditAspects.map(({ reviews }) => reviews.length),
      droppedAspects: input.droppedAspects.length,
    }).toEqual({
      pullRequests: [
        ["merged", true, LATER.getTime(), 1],
        ["closed", true, LATER.getTime(), 1],
      ],
      startedRuns: 2,
      retryCount: 1,
      mergedItemRuns: 3,
      reviews: 1,
      handedOffFindings: 1,
      spending: 3,
      records: 1,
      atPullRequests: 1,
      pairs: 1,
      launches: 1,
      models: 1,
      sendBacks: {
        gateRedos: [
          "requirements_gate_to_requirements",
          "design_gate_to_design",
        ],
        gateArrivals: { requirements: 1, design: 1 },
        changeRequestKinds: [["review_finding"]],
        pullRequestRedos: [null],
        pullRequestsInReview: 1,
      },
      auditAspects: [2],
      droppedAspects: 1,
    });
  });

  test.each(SCOPES)(
    "are those of a factory that holds only the matching records (%s)",
    (_case, scope, indexes) => {
      GROUPS.forEach(addGroup);
      addFailures();

      expect(withoutNumbers(read(scope))).toEqual(
        readOnly(GROUPS.filter(({ index }) => indexes.includes(index))),
      );
    },
  );

  test.each(SCOPES)(
    "of each bucket are those of the same dates read alone (%s)",
    (_case, scope) => {
      GROUPS.forEach(addGroup);
      addFailures();
      const source = createSqliteMetricsSource(db);

      expect(source.readSeries(DAYS, scope).map(computeSeriesMetrics)).toEqual(
        DAYS.map((day) => computeSeriesMetrics(source.read(day, scope))),
      );
    },
  );

  test("keep the internal errors and the unexpected stops of the whole factory", () => {
    addFailures();

    const { failures, internalErrorCounts } = read({
      productId: SHOP,
      repository: WEB,
    });

    expect([
      failures.internalErrors.count,
      failures.unexpectedStops.count,
      internalErrorCounts.length,
    ]).toEqual([1, 1, 1]);
  });

  test("count the records of an item in the trash", () => {
    addGroup({ index: 1, productId: SHOP, repository: WEB });
    db.update(workItems).set({ deletedAt: LATER }).run();

    const input = read({ productId: SHOP, repository: WEB });

    expect([input.pullRequests.length, input.startedRuns.length]).toEqual([
      2, 2,
    ]);
  });

  test("ask the database no more often for more buckets", () => {
    GROUPS.forEach(addGroup);
    const source = createSqliteMetricsSource(db);
    const scope = { productId: SHOP, repository: WEB };
    const prepare = spyOn(db.$client, "prepare");
    const query = spyOn(db.$client, "query");
    const asked = () => prepare.mock.calls.length + query.mock.calls.length;
    try {
      // 同じ範囲を、1つの区切りで読む。記録のない期間は、読まずに済ませる問い合わせがあるため。
      source.readSeries([PERIOD], scope);
      const one = asked();
      source.readSeries(DAYS, scope);

      expect([one > 0, asked() - one]).toEqual([true, one]);
    } finally {
      prepare.mockRestore();
      query.mockRestore();
    }
  });
});

describe("an item that moved to another repository", () => {
  beforeEach(() => {
    addItem("item", SHOP);
    addRun(
      "old",
      "item",
      { repository: WEB, startedAt: INSIDE },
      { result: "failed", costUsd: 1 },
    );
    addRun(
      "new",
      "item",
      { repository: API, attempt: 2, startedAt: LATER },
      { result: "succeeded", prNumber: 7, costUsd: 2 },
    );
  });

  test("leaves out of the cost of a merge what it used in the other repository", () => {
    addChange("item", "new", "done", "pr_merged");

    const costs = (repository: string) =>
      read({ repository }).mergedItemRuns.map(({ costUsd }) => costUsd);

    expect([costs(WEB), costs(API)]).toEqual([[], [2]]);
  });

  test("counts a retry in the repository of the last run before it", () => {
    // 1回目は、古い実行の後で、新しい実行の前である。2回目は、新しい実行の後である。
    addChange("item", null, "todo", "retry", new Date(INSIDE.getTime() + 1000));
    addChange("item", null, "todo", "retry", new Date(LATER.getTime() + 1000));
    addChange("item", null, "todo", "retry", new Date(LATER.getTime() + 2000));

    const retries = (scope: MetricsScope) => read(scope).retryCount;

    expect([
      retries({ repository: WEB }),
      retries({ repository: API }),
      retries({ productId: SHOP, repository: API }),
      retries({ productId: BLOG, repository: API }),
      retries({ productId: SHOP }),
    ]).toEqual([1, 2, 2, 0, 3]);
  });
});

describe("repositories", () => {
  test("lists the repositories of the runs once each, by name", () => {
    addItem("item", null);
    addRun("run-1", "item", { repository: WEB });
    addRun("run-2", "item", { repository: API, attempt: 2 });
    addRun("run-3", "item", { repository: WEB, attempt: 3 });

    expect(createSqliteMetricsSource(db).repositories()).toEqual([API, WEB]);
  });

  test("is empty without runs", () => {
    expect(createSqliteMetricsSource(db).repositories()).toEqual([]);
  });
});
