import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq, sql } from "drizzle-orm";
import { hc } from "hono/client";
import { z } from "zod";

import {
  missingImagesText,
  notCapturedText,
  type RunScreenshotsRecord,
} from "@/client/features/work-items/lib/run-screenshots";
import { createAcknowledgeIssueChanges } from "@/server/application/acknowledge-issue-changes";
import { createAddProduct } from "@/server/application/add-product";
import { createAddRepository } from "@/server/application/add-repository";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createAddWorkItemWithImages } from "@/server/application/add-work-item-with-images";
import { createApproveGateDocument } from "@/server/application/approve-gate-document";
import { createApprovePush } from "@/server/application/approve-push";
import { createCancelWorkItem } from "@/server/application/cancel-work-item";
import { createCheckLeftoverIssues } from "@/server/application/check-leftover-issues";
import { createCheckRepository } from "@/server/application/check-repository";
import { createReadinessForTest } from "@/server/application/check-work-item-readiness.test-support";
import { createClearFactoryHold } from "@/server/application/clear-factory-hold";
import { createClearProductExtension } from "@/server/application/clear-product-extension";
import { createCloseAndCancelWorkItem } from "@/server/application/close-and-cancel-work-item";
import { createCloseAndRetryWorkItem } from "@/server/application/close-and-retry-work-item";
import { createCloseIssues } from "@/server/application/close-issues";
import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";
import { createCompleteNoChange } from "@/server/application/complete-no-change";
import { createConfirmWorkItem } from "@/server/application/confirm-work-item";
import { createContinueWorkItem } from "@/server/application/continue-work-item";
import { createCreateExtensionRepository } from "@/server/application/create-extension-repository";
import { createDecideLeftoverIssue } from "@/server/application/decide-leftover-issue";
import { createDeleteProduct } from "@/server/application/delete-product";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createFactoryHold } from "@/server/application/factory-hold";
import { createFindingFixProgress } from "@/server/application/finding-fix-progress";
import { createFixRereviewWaits } from "@/server/application/fix-rereview-waits";
import {
  createGetAuditDefect,
  createGetAuditDefects,
} from "@/server/application/get-audit-defects";
import { createGetAuditProposal } from "@/server/application/get-audit-proposal";
import { createGetAuditProposalDraft } from "@/server/application/get-audit-proposal-draft";
import { createGetAuditProposals } from "@/server/application/get-audit-proposals";
import { createGetFactory } from "@/server/application/get-factory";
import {
  createGetMetrics,
  createGetSeriesMetrics,
} from "@/server/application/get-metrics";
import { createGetMetricsSeries } from "@/server/application/get-metrics-series";
import { createGetProduct } from "@/server/application/get-product";
import { createGetRepeatedFailures } from "@/server/application/get-repeated-failures";
import { createGetRunSandbox } from "@/server/application/get-run-sandbox";
import { createGetWorkItem } from "@/server/application/get-work-item";
import {
  createGithubIntakeStatus,
  createReadGithubNow,
} from "@/server/application/github-intake-status";
import { createHeldCiChanges } from "@/server/application/held-ci-files";
import { createHoldWorkItem } from "@/server/application/hold-work-item";
import { createListCiFiles } from "@/server/application/list-ci-files";
import { createListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import { createListFinishedWorks } from "@/server/application/list-finished-works";
import { createListLeftoverIssues } from "@/server/application/list-leftover-issues";
import { createListOpenMatches } from "@/server/application/list-open-matches";
import { createListProducts } from "@/server/application/list-products";
import { createListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import { createListRepositorySetups } from "@/server/application/list-repository-setups";
import { createListRuns } from "@/server/application/list-runs";
import { createListSettingChanges } from "@/server/application/list-setting-changes";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createSavedFilters } from "@/server/application/manage-saved-filters";
import { createMoveWorkItem } from "@/server/application/move-work-item";
import { createPauseWorkItem } from "@/server/application/pause-work-item";
import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type {
  GithubIssues,
  IssueState,
} from "@/server/application/ports/github-issues";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import {
  createPullRequestConflicts,
  type PullRequestConflicts,
} from "@/server/application/pull-request-conflicts";
import { createPullRequestWaits } from "@/server/application/pull-request-waits";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createReadCiFile } from "@/server/application/read-ci-file";
import { createReadDesignMockup } from "@/server/application/read-design-mockup";
import { createReadRecording } from "@/server/application/read-recording";
import { createReadScreenshot } from "@/server/application/read-screenshot";
import { createReadScreenshotMockup } from "@/server/application/read-screenshot-mockup";
import { createReadWorkItemImage } from "@/server/application/read-work-item-image";
import { createReadWorkLog } from "@/server/application/read-work-log";
import { createRecentFinishedRuns } from "@/server/application/recent-finished-runs";
import { createRecheckProductExtension } from "@/server/application/recheck-product-extension";
import { createRecheckRepository } from "@/server/application/recheck-repository";
import { createRecordCloseReason } from "@/server/application/record-close-reason";
import { createRedoGateDocument } from "@/server/application/redo-gate-document";
import { createRedoMockup } from "@/server/application/redo-mockup";
import { createReleaseWorkItem } from "@/server/application/release-work-item";
import { createRemoveRepository } from "@/server/application/remove-repository";
import { createRemoveWorkItemImage } from "@/server/application/remove-work-item-image";
import { createRenameProduct } from "@/server/application/rename-product";
import { createRequestChanges } from "@/server/application/request-changes";
import { createRequestConflictResolution } from "@/server/application/request-conflict-resolution";
import { createRequestMergedAudit } from "@/server/application/request-merged-audit";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import { createRestoreProduct } from "@/server/application/restore-product";
import { createRestoreRepository } from "@/server/application/restore-repository";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";
import { createResumeWorkItem } from "@/server/application/resume-work-item";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createRunControl } from "@/server/application/run-control";
import { createSetAuditDefectTreatment } from "@/server/application/set-audit-defect-treatment";
import { createSetAuditProposalTreatment } from "@/server/application/set-audit-proposal-treatment";
import { createSetFactoryHold } from "@/server/application/set-factory-hold";
import { createSetProductExtension } from "@/server/application/set-product-extension";
import { createSetProductIssueLabel } from "@/server/application/set-product-issue-label";
import { createSetProductRunLimits } from "@/server/application/set-product-run-limits";
import { createStartBlocks } from "@/server/application/start-blocks";
import { createStartState } from "@/server/application/start-state";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import { createUpdateRun } from "@/server/application/update-run";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import { createWithdrawChangeRequest } from "@/server/application/withdraw-change-request";
import {
  MOCKUP_FAILURE_REASONS,
  MOCKUP_SKIP_REASONS,
  type MockupResult,
} from "@/server/domain/design-mockup";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { issueClosingNoticeText } from "@/server/domain/issue-closure";
import type { MockupRevisionResult } from "@/server/domain/mockup-revision";
import type { GithubRepository } from "@/server/domain/repository-access";
import { FAILURE_KINDS, PAUSE_REASONS, RUN_RESULTS } from "@/server/domain/run";
import {
  isScreenshotReason,
  type ScreenshotReason,
  type ScreenshotResult,
} from "@/server/domain/screenshots";
import { pngOf } from "@/server/domain/screenshots.test-support";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  audits,
  githubIssues,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditDefectStore } from "@/server/infrastructure/db/sqlite-audit-defect-store";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteDesignMockupRepository } from "@/server/infrastructure/db/sqlite-design-mockup-repository";
import { createSqliteDesignRedoRepository } from "@/server/infrastructure/db/sqlite-design-redo-repository";
import { createSqliteDesignRefutationRepository } from "@/server/infrastructure/db/sqlite-design-refutation-repository";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteFindingFixStore } from "@/server/infrastructure/db/sqlite-finding-fix-store";
import { createSqliteFinishedWorkSource } from "@/server/infrastructure/db/sqlite-finished-work-source";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteIssueClosureStore } from "@/server/infrastructure/db/sqlite-issue-closure-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteIssueLeftoverStore } from "@/server/infrastructure/db/sqlite-issue-leftover-store";
import { createSqliteItemOverviewRepository } from "@/server/infrastructure/db/sqlite-item-overview-repository";
import { createSqliteMergedAuditStore } from "@/server/infrastructure/db/sqlite-merged-audit-store";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import {
  createSqliteMockupRevisionRepository,
  insertMockupRevision,
} from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteOpenMatchSource } from "@/server/infrastructure/db/sqlite-open-match-source";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteRepeatedFailureSource } from "@/server/infrastructure/db/sqlite-repeated-failure-source";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRepositoryCandidateCache } from "@/server/infrastructure/db/sqlite-repository-candidate-cache";
import { createSqliteRequirementsRedoRepository } from "@/server/infrastructure/db/sqlite-requirements-redo-repository";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteReviewThreadResolveStore } from "@/server/infrastructure/db/sqlite-review-thread-resolve-store";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRecordingRepository } from "@/server/infrastructure/db/sqlite-run-recording-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteRunScreenshotsRepository } from "@/server/infrastructure/db/sqlite-run-screenshots-repository";
import { createSqliteSavedFilterStore } from "@/server/infrastructure/db/sqlite-saved-filter-store";
import { createSqliteSettingChangeRepository } from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createRecordingFiles } from "@/server/infrastructure/recording-files";
import { createScreenshotFiles } from "@/server/infrastructure/screenshot-files";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import { type AppType, createApi } from "@/server/presentation/api";
import { jstPeriod } from "@/server/presentation/jst-date";
import { workFilter } from "@/server/presentation/schemas/work-filter";
import type { Run } from "@/shared/api-types";
import { gateOf } from "@/shared/gate-review";
import {
  mockupRevisionNoticeOf,
  mockupRevisionProgressText,
  mockupRevisionResultText,
} from "@/shared/mockup-revision-text";

const HEADERS = { Host: "127.0.0.1:3000" };

let db: AppDatabase;
let api: ReturnType<typeof createApi>;

// 見張りの回をすぐ流すよう頼まれた回数。
let rounds: number;

// GitHub へ ID で問い合わせた回数と、一覧を読んだ回数。実物の gh とネットワークには出ない。
let asked: { byId: number; lists: number };

// 偽の GitHub の、PR の状態と、閉じる呼び出しが通るか。閉じた PR の番号は `closedPullRequests` に残る。
let pullRequestState: "open" | "closed";
let closeSucceeds: boolean;
let closedPullRequests: number[];

// 登録の前の確かめの、偽のエージェント。起こされた回数と、答えを返す前に待つ関門。
let readinessAgent: {
  requests: AgentRequest[];
  outcome: Promise<AgentOutcome>;
};

// PR が衝突しているタスクの印。取り込みが付け外しするものを、テストが直に付け外しする。
let pullRequestConflicts: PullRequestConflicts;

// 偽の GitHub に、作るよう頼まれたリポジトリの引数と、テンプレートを push した先。実物の gh と git には出ない。
let createdRepositories: { created: string[]; templates: string[] };

// 偽の GitHub が答えるリポジトリ。ID は `R_` に名前を続けたもので、どれも push できる組織のリポジトリとして答える。
function fakeRepository(fullName: string): GithubRepository {
  return {
    githubId: `R_${fullName}`,
    fullName,
    isPrivate: false,
    isArchived: false,
    permission: "ADMIN",
    owner: { kind: "organization", login: "acme", viewerIsMember: true },
  };
}

// 録画のファイルを読む場所。録画のテストだけが、一時フォルダに替える。
const recordingDirs = { runs: "/data/runs" };

const HELD_RUN_ID = "0190d1c2-aaaa-7bbb-8ccc-000000000001";
const HELD_HEAD = "b".repeat(40);

// 止めた実行の複製の代わり。ワークフローを1つ変えた差分を返す。
const HELD_GIT = {
  treeDiff: async () => [
    {
      status: "M" as const,
      path: ".github/workflows/ci.yml",
      oldMode: "100644",
      newMode: "100644",
      oldOid: "1".repeat(40),
      newOid: "2".repeat(40),
      added: 1,
      deleted: 1,
    },
  ],
  listSymlinks: async () => [],
  mergeBase: async () => undefined,
  isAncestor: async () => true,
  readBlob: async (_fullName: string, oid: string) => ({
    kind: "text" as const,
    text: oid.startsWith("1") ? "on: push\n" : "on: pull_request\n",
  }),
  blobSizes: async (_fullName: string, oids: readonly string[]) =>
    new Map(oids.map((oid) => [oid, 10])),
  hasWorktree: async () => true,
};

// 手つかずで止まった入力待ちのタスクの、作業のフォルダの今の状態の代わり。テストごとに戻す。
const COMPLETE_START = "c".repeat(40);
const workTree: {
  head: string | undefined;
  clean: boolean;
  currentBranch: string | null;
} = {
  head: COMPLETE_START,
  clean: true,
  currentBranch: "feature/afk-1",
};

// main.ts と同じ組み立てを、本物の保存先と :memory: の DB で行う。
// GitHub、claude のログイン、git の portsだけは偽物にする。
beforeEach(() => {
  db = openTestDatabase();
  rounds = 0;
  asked = { byId: 0, lists: 0 };
  pullRequestState = "open";
  closeSucceeds = true;
  closedPullRequests = [];
  pullRequestConflicts = createPullRequestConflicts();
  readinessAgent = {
    requests: [],
    outcome: Promise.resolve({
      kind: "completed",
      sessionId: "s1",
      totalCostUsd: 0.05,
      resultText: "Done.",
      structuredOutput: { missing: [] },
      durationMs: 1,
      rateLimit: null,
    }),
  };
  createdRepositories = { created: [], templates: [] };
  const repository = createSqliteWorkItemRepository(db);
  const metricsSource = createSqliteMetricsSource(db);
  const getMetrics = createGetMetrics({ source: metricsSource });
  const getSeriesMetrics = createGetSeriesMetrics({ source: metricsSource });
  const productRepository = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  const runRepository = createSqliteRunRepository(db);
  const settingsRepository = createSqliteFactorySettingsRepository(db, {
    clock: systemClock,
  });
  const changeRequestRepository = createSqliteChangeRequestRepository(db);
  const github: GithubRepositories = {
    listViewerRepositories: async () => {
      asked.lists += 1;
      return {
        ok: true,
        value: {
          viewerLogin: "me",
          repositories: [fakeRepository("acme/blog-web")],
          truncated: false,
        },
      };
    },
    findById: async (githubId) => {
      asked.byId += 1;
      return {
        ok: true,
        value: {
          viewerLogin: "me",
          repository: fakeRepository(githubId.slice(2)),
        },
      };
    },
    findByName: async (fullName) => ({
      ok: true,
      value: { viewerLogin: "me", repository: fakeRepository(fullName) },
    }),
  };
  const reviewLinks = createResolveReviewOrigin({
    repository,
    runs: runRepository,
    pullRequests: createSqlitePullRequestIntakeStore(db),
    issues: createSqliteIssueIntakeStore(db, () => {}),
    products: productRepository,
  });
  const findingFixes = createFindingFixProgress({
    entries: createSqliteFindingFixStore(db),
    handoffs: createSqliteReviewHandoffStore(db),
    fixRereviews: createSqliteFixRereviewStore(db),
    changeRequests: changeRequestRepository,
    settings: settingsRepository,
    workItems: repository,
    pullRequests: createSqlitePullRequestIntakeStore(db),
    origins: reviewLinks,
    runs: runRepository,
    clock: systemClock,
    findingHolds: { labelOf: () => undefined },
    factoryStops: () => [],
    onError: () => undefined,
  });
  const blocks = createStartBlocks();
  const pullRequestWaits = createPullRequestWaits({
    ciRepair: () => undefined,
    workItems: repository,
    products: productRepository,
    runs: runRepository,
    changeRequests: createSqliteChangeRequestRepository(db),
    inputRequests: createSqliteInputRequestRepository(db),
    fixRereviews: createSqliteFixRereviewStore(db),
    settings: settingsRepository,
    blocks,
    findingHolds: { labelOf: () => undefined },
    reviewHold: () => false,
    reviewLinks,
    pullRequests: createSqlitePullRequestIntakeStore(db),
    conflicts: pullRequestConflicts,
    findingFixes,
    cleanReviews: { postPending: () => false },
    automatedIdle: () => undefined,
    factoryStops: () => [],
    overlapOf: () => undefined,
    clock: systemClock,
    onError: () => undefined,
  });
  const control = createRunControl();
  const ports = { clock: systemClock, idGenerator: uuidV7IdGenerator };
  const setProductExtension = createSetProductExtension({
    repository: productRepository,
    github,
    extensionChecks: { forget: () => undefined },
    blocks,
    onMayStart: () => undefined,
  });
  const retryWorkItem = createRetryWorkItem({
    workItems: repository,
    splits: createSqliteWorkItemSplitRepository(db),
    runs: runRepository,
    inputRequests: createSqliteInputRequestRepository(db),
    git: { removeWorktree: async () => {} },
    cleanups: createSqliteRunCleanupRepository(db),
    control,
    dirs: { runs: "/data/runs" },
    clock: systemClock,
  });
  const pullRequests: Pick<PullRequestHost, "state" | "close"> = {
    state: async () =>
      pullRequestState === "open"
        ? {
            state: "open",
            mergeable: "mergeable",
            baseRefName: "main",
            headSha: null,
            approved: false,
            autoMerge: false,
          }
        : { state: "closed" },
    close: async ({ number }) => {
      if (!closeSucceeds) {
        return { ok: false, detail: "gh failed", unconfirmed: false };
      }
      closedPullRequests.push(number);
      return { ok: true, detail: "" };
    },
  };
  const listRepositorySetups = createListRepositorySetups({
    products: productRepository,
    workItems: repository,
    configs: { last: () => undefined },
  });
  const factoryHold = createFactoryHold({ clock: systemClock });
  // 更新を始める口を持たないサーバーと同じ。予約は断る。
  const updateRun = createUpdateRun({
    countError: () => {},
    updates: { status: () => ({ kind: "not-service" }), recheck: () => {} },
    records: { read: async () => undefined },
    starter: undefined,
    hold: factoryHold,
    busy: () => false,
    autoUpdate: () => false,
    autoUpdateIntervalHours: () => 0,
    lastUpdate: { endedAtMs: () => null },
    starts: { lastTag: () => null, remember: () => {} },
    onError: () => {},
    log: () => {},
    clock: systemClock,
    server: { commit: null, startedAtMs: 0 },
    onMayStart: () => {},
    isStopped: () => false,
  });
  const addWorkItem = createAddWorkItem({
    repository,
    products: productRepository,
    links: createSqliteAuditProposalLinkStore(db),
    ...ports,
  });
  api = createApi({
    // 組み立ては、`assistant.medium.test.ts` が確かめる。
    answerQuestion: () => Promise.reject(new Error("not used here")),
    checkWorkItemReadiness: createReadinessForTest({
      products: productRepository,
      runs: runRepository,
      workItems: repository,
      agent: {
        run: (request) => {
          readinessAgent.requests.push(request);
          return readinessAgent.outcome;
        },
      },
    }),
    confirmWorkItem: createConfirmWorkItem({
      workItems: repository,
      runs: runRepository,
      postMerge: createSqlitePostMergeWatchStore(db),
      clock: systemClock,
    }),
    requestMergedAudit: createRequestMergedAudit({
      workItems: repository,
      postMerge: createSqlitePostMergeWatchStore(db),
      products: productRepository,
      audits: createSqliteMergedAuditStore(db),
      proposals: createSqliteAuditProposalStore(db),
      ...ports,
    }),
    requestReviewPost: async () => ({ ok: true }),
    requestRereview: async () => ({ ok: true }),
    acknowledgeIssueChanges: createAcknowledgeIssueChanges({
      workItems: repository,
      issues: createSqliteIssueIntakeStore(db, () => {}),
      requestRound: () => {
        rounds += 1;
      },
    }),
    addWorkItem,
    addWorkItemWithImages: createAddWorkItemWithImages({ add: addWorkItem }),
    readWorkItemImage: createReadWorkItemImage({
      workItems: repository,
      images: createSqliteWorkItemImageRepository(db),
    }),
    removeWorkItemImage: createRemoveWorkItemImage({
      workItems: repository,
      images: createSqliteWorkItemImageRepository(db),
    }),
    listWorkItems: createListWorkItems({
      splits: createSqliteWorkItemSplitRepository(db),
      postMerge: createSqlitePostMergeWatchStore(db),
      clock: systemClock,
      findingFixes,
      pullRequestWaits,
      repository,
      runs: runRepository,
      products: productRepository,
      changeRequests: changeRequestRepository,
      inputRequests: createSqliteInputRequestRepository(db),
      blocks,
      conflicts: pullRequestConflicts,
      ciRepair: () => undefined,
      issues: createSqliteIssueIntakeStore(db, () => {}),
      stopResumes: () => new Map(),
      factoryStops: () => [],
      cleanReviews: { awaitsPost: () => false },
      lineageOf: () => ({ parent: null, origin: null }),
    }),
    listFinishedWorkItems: createListFinishedWorkItems({
      repository,
      runs: runRepository,
      splits: createSqliteWorkItemSplitRepository(db),
      parentOf: () => null,
    }),
    listFinishedWorks: createListFinishedWorks({
      works: createSqliteFinishedWorkSource(db),
      repository,
      runs: runRepository,
      splits: createSqliteWorkItemSplitRepository(db),
      parentOf: () => null,
      clock: systemClock,
    }),
    listOpenMatches: createListOpenMatches({
      matches: createSqliteOpenMatchSource(db),
      clock: systemClock,
    }),
    savedFilters: createSavedFilters({
      store: createSqliteSavedFilterStore(
        db,
        (value) => workFilter.safeParse(value).data,
      ),
      clock: systemClock,
      idGenerator: uuidV7IdGenerator,
    }),
    listLeftoverIssues: createListLeftoverIssues({
      leftovers: createSqliteIssueLeftoverStore(db),
      runs: runRepository,
      workItems: repository,
      issues: createSqliteIssueIntakeStore(db, () => {}),
      splits: createSqliteWorkItemSplitRepository(db),
      products: productRepository,
    }),
    getWorkItem: createGetWorkItem({
      itemOverviews: createSqliteItemOverviewRepository(db),
      images: createSqliteWorkItemImageRepository(db),
      ciRepairsOf: () => [],
      pullRequestWaits,
      fixRereviews: createSqliteFixRereviewStore(db),
      splits: createSqliteWorkItemSplitRepository(db),
      findingFixes,
      repository,
      products: productRepository,
      runs: runRepository,
      inputRequests: createSqliteInputRequestRepository(db),
      changeRequests: changeRequestRepository,
      issues: createSqliteIssueIntakeStore(db, () => {}),
      postMerge: createSqlitePostMergeWatchStore(db),
      audits: createSqliteMergedAuditStore(db),
      closures: createSqliteIssueClosureStore(db),
      leftovers: createSqliteIssueLeftoverStore(db),
      pullRequests: createSqlitePullRequestIntakeStore(db),
      blocks,
      holds: createCommentIntakeHolds(),
      conflicts: pullRequestConflicts,
      backoff: createQueryBackoff(),
      automatedIdle: () => undefined,
      factoryStops: () => [],
      findingHolds: { labelOf: () => undefined },
      reviewHold: () => false,
      reviewLinks,
      settings: createSqliteFactorySettingsRepository(db, {
        clock: systemClock,
      }),
      clock: systemClock,
    }),
    updateWorkItem: createUpdateWorkItem({
      repository,
      products: productRepository,
      pullRequests: {
        findByWorkItem: () => undefined,
        pullRequestCancelReason: () => null,
      },
      runs: runRepository,
      inputRequests: createSqliteInputRequestRepository(db),
      clock: systemClock,
    }),
    deleteWorkItem: createDeleteWorkItem({
      repository,
      patternJudging: { isJudging: () => false },
      clock: systemClock,
    }),
    restoreWorkItem: createRestoreWorkItem({ repository, clock: systemClock }),
    moveWorkItem: createMoveWorkItem({ repository }),
    addProduct: createAddProduct({ repository: productRepository, ...ports }),
    listProducts: createListProducts({ repository: productRepository }),
    listRepositorySetups,
    getProduct: createGetProduct({
      repository: productRepository,
      settings: settingsRepository,
      configs: { last: () => undefined },
      extensionChecks: { last: () => undefined },
      setups: listRepositorySetups,
    }),
    renameProduct: createRenameProduct({
      repository: productRepository,
      clock: systemClock,
    }),
    setProductIssueLabel: createSetProductIssueLabel({
      repository: productRepository,
      onSaved: () => {},
    }),
    setProductRunLimits: createSetProductRunLimits({
      repository: productRepository,
    }),
    deleteProduct: createDeleteProduct({
      repository: productRepository,
      clock: systemClock,
    }),
    restoreProduct: createRestoreProduct({ repository: productRepository }),
    addRepository: createAddRepository({
      repository: productRepository,
      github,
      ...ports,
      onMayStart: () => undefined,
    }),
    removeRepository: createRemoveRepository({ repository: productRepository }),
    setProductExtension,
    createExtensionRepository: createCreateExtensionRepository({
      logError: () => {},
      products: productRepository,
      hold: { active: () => false },
      creator: {
        createPrivate: async (argument) => {
          createdRepositories.created.push(argument);
          return {
            ok: true,
            fullName: argument.includes("/") ? argument : `me/${argument}`,
          };
        },
      },
      github,
      git: {
        readIdentity: async () => ({ name: "A", email: "a@example.com" }),
      },
      template: {
        prepare: () => ({
          ok: true,
          push: async (fullName) => {
            createdRepositories.templates.push(fullName);
            return { ok: true };
          },
        }),
      },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      link: setProductExtension,
      clock: systemClock,
      log: () => undefined,
    }),
    clearProductExtension: createClearProductExtension({
      repository: productRepository,
      blocks,
      onMayStart: () => undefined,
    }),
    recheckProductExtension: createRecheckProductExtension({
      products: productRepository,
      extensionChecks: {
        invalidate: () => undefined,
        beginRound: () => ({
          check: async () => ({ kind: "unsynced", empty: false }),
        }),
      },
      blocks,
      gitTurn: (task) => task(),
      onMayStart: () => undefined,
    }),
    restoreRepository: createRestoreRepository({
      repository: productRepository,
      github,
      ...ports,
      onMayStart: () => undefined,
    }),
    // 点検は、このファイルでは使わない。応答は api.small.test.ts が確かめる。
    listAllScheduledChecks: () => [],
    listScheduledChecks: () => undefined,
    refreshScheduledChecks: () => Promise.reject(new Error("not used here")),
    saveScheduledCheck: () => Promise.reject(new Error("not used here")),
    deleteScheduledCheck: () => ({ ok: false, reason: "not_found" }),
    requestScheduledCheck: () => ({ ok: false, reason: "not_found" }),
    recheckRepository: createRecheckRepository({
      products: productRepository,
      checkRepository: createCheckRepository({
        products: productRepository,
        github,
        clock: systemClock,
      }),
      configs: {
        beginRound: () => ({
          check: async () => ({ kind: "unsynced", empty: false }),
        }),
      },
      blocks,
      gitTurn: (task) => task(),
      onMayStart: () => undefined,
    }),
    listRepositoryCandidates: createListRepositoryCandidates({
      cache: createSqliteRepositoryCandidateCache(db),
      github,
      products: productRepository,
      clock: systemClock,
      log: () => undefined,
    }),
    getFactory: createGetFactory({
      onFailure: () => {},
      scheduledChecks: { listActive: () => [], listAttempts: () => [] },
      surges: { open: () => null },
      phones: { list: () => [] },
      ciRepair: () => undefined,
      findingHolds: { labelOf: () => undefined },
      version: { commit: null, tag: null },
      updates: { view: async () => ({ kind: "not-service" }) },
      githubIntake: {
        view: () => ({
          issues: {
            enabled: false,
            reading: false,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
          pullRequests: {
            enabled: false,
            reading: false,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
        }),
      },
      away: { current: () => null, hasLast: () => false },
      findingFixes,
      cleanReviews: { awaitsPost: () => false },
      extensionChecks: { last: () => undefined, requestedAt: () => undefined },
      settings: settingsRepository,
      status: {
        login: async () => ({ loggedIn: false, expiresAt: null }),
        loginCommand: () => "claude auth login",
        lastRateLimit: () => null,
      },
      runs: runRepository,
      changeRequests: createSqliteChangeRequestRepository(db),
      posts: createSqliteReplyPostStore(db),
      conflicts: pullRequestConflicts,
      ci: { finishedHead: () => undefined },
      pullRequestWaits,
      control,
      finishedRuns: createRecentFinishedRuns({ runs: runRepository }),
      workItems: repository,
      inputRequests: createSqliteInputRequestRepository(db),
      products: productRepository,
      configs: { last: () => undefined },
      issues: createSqliteIssueIntakeStore(db, () => {}),
      postMerge: createSqlitePostMergeWatchStore(db),
      blocks,
      state: createStartState(),
      hold: factoryHold,
      processes: { activeCount: () => 0 },
      work: { count: () => 0 },
      clock: systemClock,
      loginTimeoutMs: 1000,
      log: () => {},
    }),
    getMetrics,
    getMetricsSeries: createGetMetricsSeries({
      getSeriesMetrics: (ranges) =>
        getSeriesMetrics(
          ranges.map(({ since, until }) => jstPeriod(since, until)),
        ),
      clock: systemClock,
    }),
    getRepeatedFailures: createGetRepeatedFailures({
      source: createSqliteRepeatedFailureSource(db),
      grouping: { byCheck: true },
    }),
    getAuditProposals: createGetAuditProposals({
      proposals: createSqliteAuditProposalStore(db),
    }),
    getAuditProposal: createGetAuditProposal({
      proposals: createSqliteAuditProposalStore(db),
    }),
    getAuditProposalDraft: createGetAuditProposalDraft({
      proposals: createSqliteAuditProposalStore(db),
    }),
    setAuditProposalTreatment: createSetAuditProposalTreatment({
      proposals: createSqliteAuditProposalStore(db),
      links: createSqliteAuditProposalLinkStore(db),
      draft: createGetAuditProposalDraft({
        proposals: createSqliteAuditProposalStore(db),
      }),
      settings: settingsRepository,
      products: productRepository,
      clock: systemClock,
      idGenerator: uuidV7IdGenerator,
    }),
    getAuditDefects: createGetAuditDefects({
      defects: createSqliteAuditDefectStore(db),
    }),
    getAuditDefect: createGetAuditDefect({
      defects: createSqliteAuditDefectStore(db),
    }),
    setAuditDefectTreatment: createSetAuditDefectTreatment({
      defects: createSqliteAuditDefectStore(db),
      repository,
      products: productRepository,
      clock: systemClock,
      idGenerator: uuidV7IdGenerator,
      onJudgementWaiting: () => {},
    }),
    listSettingChanges: createListSettingChanges({
      repository: createSqliteSettingChangeRepository(db),
    }),
    updateFactorySettings: createUpdateFactorySettings({
      settings: settingsRepository,
      products: productRepository,
      entry: "api",
      onSaved: () => {},
      onMayStart: () => {},
      onIssueIntakeChanged: () => {},
      onPullRequestReviewChanged: () => {},
      onMergedAuditEnabled: () => {},
    }),
    setFactoryHold: createSetFactoryHold({
      hold: factoryHold,
      onMayStart: () => {},
    }),
    clearFactoryHold: createClearFactoryHold({
      hold: factoryHold,
      onMayStart: () => {},
    }),
    readGithubNow: createReadGithubNow({
      settings: settingsRepository,
      status: createGithubIntakeStatus({
        settings: settingsRepository,
        clock: { now: () => new Date("2026-12-18T09:00:00.000Z") },
        held: () => factoryHold.active(),
      }),
      requestIssues: () => {},
      requestPullRequests: () => {},
    }),
    reserveUpdate: updateRun.reserve,
    cancelUpdate: updateRun.cancel,
    // サインインは、`api.small.test.ts` と `sign-in.small.test.ts` が確かめる。
    signIn: {
      openScreen: async () => "unsupported",
      issueCode: () => "code",
      exchange: () => ({ kind: "invalid" }),
    },
    phones: {
      view: async () => ({
        phones: [],
        registration: null,
        tunnel: { kind: "missing" },
      }),
      start: async () => false,
      tunnelCommand: () => null,
      stop: () => undefined,
      allow: () => false,
      refuse: () => undefined,
      remove: () => false,
    },
    noteScreenUse: () => undefined,
    startAway: () => {
      throw new Error("The away is not under test here.");
    },
    returnFromAway: () => ({ ok: false, reason: "not_found" }),
    getLastAway: () => null,
    getDataLocation: () => {
      throw new Error("The data location is not under test here.");
    },
    getDockerOverview: () => {
      throw new Error("The overview of Docker is not under test here.");
    },
    getWorkspaceUsage: () => {
      throw new Error("The workspace usage is not under test here.");
    },
    listRuns: createListRuns({
      findingFixes,
      runs: runRepository,
      changeRequests: changeRequestRepository,
      posts: createSqliteReplyPostStore(db),
      reviewPosts: createSqliteReviewPostStore(db),
      handoffs: createSqliteReviewHandoffStore(db),
      prePrReviews: createSqlitePrePrReviewRepository(db),
      runLaunches: createSqliteRunLaunchRepository(db),
      runRecordings: createSqliteRunRecordingRepository(db),
      runScreenshots: createSqliteRunScreenshotsRepository(db),
      runRequirements: createSqliteRunRequirementsRepository(db),
      requirementsRedos: createSqliteRequirementsRedoRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      designRefutations: createSqliteDesignRefutationRepository(db),
      designRedos: createSqliteDesignRedoRepository(db),
      mockupRevisions: createSqliteMockupRevisionRepository(db),
      fixRereviews: createSqliteFixRereviewStore(db),
      threadResolves: createSqliteReviewThreadResolveStore(db),
      fixRereviewWaits: createFixRereviewWaits(),
      settings: createSqliteFactorySettingsRepository(db, {
        clock: systemClock,
      }),
      inputRequests: createSqliteInputRequestRepository(db),
      workItems: repository,
      stopResumes: () => new Map(),
      clock: systemClock,
    }),
    recordCloseReason: createRecordCloseReason({
      workItems: repository,
      runs: runRepository,
    }),
    requestChanges: createRequestChanges({
      workItems: repository,
      runs: runRepository,
      changeRequests: changeRequestRepository,
      onMayStart: () => {},
      ...ports,
    }),
    requestConflictResolution: createRequestConflictResolution({
      workItems: repository,
      runs: runRepository,
      conflicts: pullRequestConflicts,
      changeRequests: changeRequestRepository,
      onMayStart: () => {},
      ...ports,
    }),
    withdrawChangeRequest: createWithdrawChangeRequest({
      workItems: repository,
      changeRequests: changeRequestRepository,
      clock: systemClock,
    }),
    retryWorkItem,
    closeAndRetryWorkItem: createCloseAndRetryWorkItem({
      hold: { active: () => false },
      finishReviews: () => undefined,
      workItems: repository,
      runs: runRepository,
      pullRequests,
      retry: retryWorkItem,
      clock: systemClock,
      onError: () => {},
    }),
    closeAndCancelWorkItem: createCloseAndCancelWorkItem({
      hold: { active: () => false },
      finishReviews: () => undefined,
      workItems: repository,
      runs: runRepository,
      pullRequests,
      git: { removeWorktree: async () => {} },
      cleanups: createSqliteRunCleanupRepository(db),
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onError: () => {},
    }),
    holdWorkItem: createHoldWorkItem({
      workItems: repository,
      clock: systemClock,
    }),
    releaseWorkItem: createReleaseWorkItem({
      workItems: repository,
      clock: systemClock,
    }),
    pauseWorkItem: createPauseWorkItem({
      workItems: repository,
      runs: runRepository,
      control,
      clock: systemClock,
    }),
    resumeWorkItem: createResumeWorkItem({
      workItems: repository,
      runs: runRepository,
      runRequirements: createSqliteRunRequirementsRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      clock: systemClock,
      onMayStart: () => {},
    }),
    cancelWorkItem: createCancelWorkItem({
      workItems: repository,
      runs: runRepository,
      control,
      clock: systemClock,
    }),
    uncancelWorkItem: createUncancelWorkItem({
      workItems: repository,
      runs: runRepository,
      runRequirements: createSqliteRunRequirementsRepository(db),
      requirementsRedos: createSqliteRequirementsRedoRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      designRedos: createSqliteDesignRedoRepository(db),
      mockupRevisions: createSqliteMockupRevisionRepository(db),
      git: { hasWorktree: async () => true },
      dirs: { runs: "/data/runs" },
      clock: systemClock,
    }),
    listCiFiles: createListCiFiles({
      runs: runRepository,
      heldCiChanges: createHeldCiChanges(HELD_GIT, runRepository),
      git: HELD_GIT,
    }),
    readCiFile: createReadCiFile({
      runs: runRepository,
      heldCiChanges: createHeldCiChanges(HELD_GIT, runRepository),
      git: HELD_GIT,
    }),
    readDesignMockup: createReadDesignMockup({
      workItems: repository,
      runs: runRepository,
      designMockups: createSqliteDesignMockupRepository(db),
    }),
    readRecording: createReadRecording({
      workItems: repository,
      runs: runRepository,
      runRecordings: createSqliteRunRecordingRepository(db),
      videos: createRecordingFiles(),
      dirs: recordingDirs,
    }),
    readScreenshot: createReadScreenshot({
      workItems: repository,
      runs: runRepository,
      runScreenshots: createSqliteRunScreenshotsRepository(db),
      screenshotFiles: createScreenshotFiles(),
      dirs: recordingDirs,
    }),
    readScreenshotMockup: createReadScreenshotMockup({
      workItems: repository,
      runs: runRepository,
      runScreenshots: createSqliteRunScreenshotsRepository(db),
      designMockups: createSqliteDesignMockupRepository(db),
    }),
    getRunSandbox: createGetRunSandbox({
      workItems: repository,
      runs: runRepository,
      sandboxes: undefined,
    }),
    readWorkLog: createReadWorkLog({
      workItems: repository,
      runs: runRepository,
      logs: { read: async () => ({ lines: [], headCut: false }) },
      dirs: { runs: "/data/runs" },
      calls: { listByRun: () => new Map() },
      logError: () => {},
    }),
    approvePush: createApprovePush({
      workItems: repository,
      runs: runRepository,
      git: HELD_GIT,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onMayStart: () => {},
    }),
    approveGateDocument: createApproveGateDocument({
      workItems: repository,
      runs: runRepository,
      runRequirements: createSqliteRunRequirementsRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      splits: createSqliteWorkItemSplitRepository(db),
      idGenerator: uuidV7IdGenerator,
      git: HELD_GIT,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onMayStart: () => {},
    }),
    redoGateDocument: createRedoGateDocument({
      workItems: repository,
      runs: runRepository,
      runRequirements: createSqliteRunRequirementsRepository(db),
      requirementsRedos: createSqliteRequirementsRedoRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      designRedos: createSqliteDesignRedoRepository(db),
      settings: settingsRepository,
      products: productRepository,
      git: HELD_GIT,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      ids: uuidV7IdGenerator,
      onMayStart: () => {},
    }),
    redoMockup: createRedoMockup({
      workItems: repository,
      runs: runRepository,
      runDesigns: createSqliteRunDesignRepository(db),
      mockupRevisions: createSqliteMockupRevisionRepository(db),
      settings: settingsRepository,
      products: productRepository,
      git: HELD_GIT,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onMayStart: () => {},
    }),
    continueWorkItem: createContinueWorkItem({
      workItems: repository,
      runs: runRepository,
      inputRequests: createSqliteInputRequestRepository(db),
      git: HELD_GIT,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onMayStart: () => {},
    }),
    completeNoChange: createCompleteNoChange({
      workItems: repository,
      runs: runRepository,
      inputRequests: createSqliteInputRequestRepository(db),
      git: {
        hasWorktree: async () => true,
        branchHead: async () => workTree.head,
        isClean: async () => workTree.clean,
        currentBranch: async () => workTree.currentBranch,
      },
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onMayClose: () => {},
    }),
    decideLeftoverIssue: createDecideLeftoverIssue({
      workItems: repository,
      leftovers: createSqliteIssueLeftoverStore(db),
      closures: createSqliteIssueClosureStore(db),
      issues: createSqliteIssueIntakeStore(db, () => {}),
      splits: createSqliteWorkItemSplitRepository(db),
      products: productRepository,
      clock: systemClock,
      onMayClose: () => {},
    }),
  });
});

afterEach(() => {
  db.$client.close();
});

function post(body: unknown) {
  return api.request("/api/work-items", {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patch(id: string, body: unknown) {
  return api.request(`/api/work-items/${id}`, {
    method: "PATCH",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function remove(id: string) {
  return api.request(`/api/work-items/${id}`, {
    method: "DELETE",
    headers: HEADERS,
  });
}

function restore(id: string) {
  return api.request(`/api/work-items/${id}/restore`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: "{}",
  });
}

function move(id: string, afterId: string | null) {
  return api.request(`/api/work-items/${id}/move`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify({ afterId }),
  });
}

async function listIds(): Promise<string[]> {
  const list = z
    .object({ items: z.array(z.object({ id: z.string() })) })
    .parse(await get("/api/work-items"));
  return list.items.map((item) => item.id);
}

async function addItem(): Promise<string> {
  const added = await post({
    title: "Add a work item",
    kind: "chore",
    description: "Why",
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

// 進行中の実行を持つ、進行中のタスクを足す。
async function addRunningItem(): Promise<string> {
  const id = await addItem();
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: id,
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: new Date("2026-12-04T09:00:00.000Z"),
  });
  db.update(workItems)
    .set({ status: "running" })
    .where(eq(workItems.id, id))
    .run();
  return id;
}

function action(id: string, path: "pause" | "resume" | "cancel" | "uncancel") {
  return api.request(`/api/work-items/${id}/${path}`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: "{}",
  });
}

async function get(path: string): Promise<unknown> {
  const response = await api.request(path, { headers: HEADERS });
  return response.json();
}

// 先頭のバイトだけを持つ、PNG の形の画像。
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01,
]);

function postWithImages(images: readonly Uint8Array<ArrayBuffer>[]) {
  const body = new FormData();
  body.append("item", JSON.stringify({ title: "See it", kind: "feature" }));
  for (const image of images) body.append("image", new File([image], "a.txt"));
  return api.request("/api/work-items/with-images", {
    method: "POST",
    headers: HEADERS,
    body,
  });
}

async function addWithImages(): Promise<{ id: string; imageId: string }> {
  const added = await postWithImages([PNG_BYTES, PNG_BYTES]);
  const { id } = z.object({ id: z.uuid() }).parse(await added.json());
  const [first] = await imageIds(id);
  if (first === undefined) throw new Error("the item has no image");
  return { id, imageId: first };
}

async function imageIds(id: string): Promise<string[]> {
  return z
    .object({ images: z.array(z.object({ id: z.uuid() })) })
    .parse(await get(`/api/work-items/${id}`))
    .images.map((image) => image.id);
}

async function imageBytes(id: string, imageId: string) {
  const response = await api.request(
    `/api/work-items/${id}/images/${imageId}`,
    { headers: HEADERS },
  );
  return response.status === 200 ? await response.bytes() : response.status;
}

describe("the images of a work item", () => {
  test("returns the bytes of an image that came with the item", async () => {
    const { id, imageId } = await addWithImages();

    expect(await imageBytes(id, imageId)).toEqual(PNG_BYTES);
  });

  test("adds no item when one of the images is refused", async () => {
    await postWithImages([PNG_BYTES, new Uint8Array([1, 2, 3])]);

    expect(await listIds()).toEqual([]);
  });

  test("takes out only the image that was asked for", async () => {
    const { id, imageId } = await addWithImages();
    const before = await imageIds(id);

    await api.request(`/api/work-items/${id}/images/${imageId}`, {
      method: "DELETE",
      headers: HEADERS,
    });

    expect(await imageIds(id)).toEqual(before.slice(1));
  });

  test("hides an image while its item is in the trash", async () => {
    const { id, imageId } = await addWithImages();
    await remove(id);

    expect(await imageBytes(id, imageId)).toBe(404);
  });

  test("does not take out an image while its item is in the trash", async () => {
    const { id, imageId } = await addWithImages();
    await remove(id);

    const response = await api.request(
      `/api/work-items/${id}/images/${imageId}`,
      { method: "DELETE", headers: HEADERS },
    );
    await restore(id);

    expect(response.status).toBe(404);
    expect(await imageBytes(id, imageId)).toEqual(PNG_BYTES);
  });

  test("shows an image again after its item is restored", async () => {
    const { id, imageId } = await addWithImages();
    await remove(id);
    await restore(id);

    expect(await imageBytes(id, imageId)).toEqual(PNG_BYTES);
  });
});

describe("assembled API", () => {
  test("lists and shows an added item", async () => {
    const added = await post({
      title: "Add a work item",
      kind: "chore",
      description: "Why",
    });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    const pages = {
      list: await get("/api/work-items"),
      detail: await get(`/api/work-items/${id}`),
    };

    expect(pages).toEqual({
      list: {
        items: [
          {
            id,
            number: 1,
            kind: "chore",
            title: "Add a work item",
            source: "ui",
            status: "todo",
            productId: null,
            createdAt: expect.any(String),
            finishedAt: null,
            run: null,
            repository: null,
            startBlocker: "no_product",
            startAfter: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            children: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            turn: null,
            parent: null,
            origin: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: {},
      },
      detail: {
        id,
        number: 1,
        kind: "chore",
        title: "Add a work item",
        description: "Why",
        source: "ui",
        status: "todo",
        finishedAt: null,
        productId: null,
        repository: null,
        startBlocker: "no_product",
        startAfter: null,
        recording: false,
        docker: false,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: true,
        pattern: null,
        patternChosenBy: null,
        patternReason: null,
        patternHardToUndo: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAt: null,
        confirmRunId: null,
        splitParent: false,
        splitChild: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        issue: null,
        pullRequest: null,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        pullRequestWait: null,
        runningFix: null,
        factoryWait: null,
        review: null,
        audit: null,
        auditRequestable: false,
        rereviewRequestable: false,
        originItem: null,
        cause: null,
        defects: [],
        postMerge: null,
        overview: null,
        images: [],
        imageFailures: [],
        doneReason: null,
        issueClose: null,
        issueLeftover: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        changeRequest: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    });
  });

  test("shows the human as the chooser of a pattern that the body sends", async () => {
    const added = await post({
      title: "Add a work item",
      kind: "feature",
      pattern: "design_first",
    });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    const detail = await get(`/api/work-items/${id}`);

    expect(detail).toMatchObject({
      pattern: "design_first",
      patternChosenBy: "human",
      patternReason: null,
    });
  });

  test("shows the human as the chooser after a change that sends the same default pattern", async () => {
    const added = await post({ title: "Add a work item", kind: "feature" });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    await patch(id, { pattern: "implementation" });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      pattern: null,
      patternChosenBy: "human",
    });
  });

  test("links an item to the review of its pull request, and the review back to the item", async () => {
    const origin = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: origin,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, origin))
      .run();
    createSqlitePullRequestIntakeStore(db).addItem({
      item: {
        id: "0197c5b0-0000-7000-8000-000000000001",
        title: "acme/web#7 のレビュー",
        kind: "review",
        description: "",
        productId: null,
        repository: null,
        source: "github_pull_request",
        status: "todo",
        createdAt: new Date("2026-12-04T10:00:00.000Z"),
        updatedAt: new Date("2026-12-04T10:00:00.000Z"),
      },
      pullRequest: {
        id: "PR_1",
        repository: "acme/web",
        repositoryId: "R_acme/web",
        number: 7,
        url: "https://github.com/acme/web/pull/7",
      },
      triggeredAt: new Date("2026-12-04T10:00:00.000Z"),
      headSha: "a".repeat(40),
      at: new Date("2026-12-04T10:00:00.000Z"),
    });

    expect([
      await get(`/api/work-items/${origin}`),
      await get("/api/work-items/0197c5b0-0000-7000-8000-000000000001"),
    ]).toMatchObject([
      {
        review: {
          id: "0197c5b0-0000-7000-8000-000000000001",
          number: 2,
          status: "todo",
          findingCount: null,
          rereviewPending: false,
        },
        audit: null,
        auditRequestable: false,
        rereviewRequestable: false,
        originItem: null,
      },
      { review: null, originItem: { id: origin, number: 1 } },
    ]);
  });

  test("shows the split, the children and the parent of an item split into children", async () => {
    const parent = await addItem();
    const at = new Date("2026-12-04T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: parent,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
    });
    db.run(sql`UPDATE work_items SET status = 'paused' WHERE id = ${parent}`);
    db.run(
      sql`UPDATE runs SET result = 'paused', pause_reason = 'design_review' WHERE id = 'run-1'`,
    );
    db.run(
      sql`INSERT INTO run_designs (run_id, design, digest, cost_usd, active_ms, created_at) VALUES ('run-1', '{}', 'digest-1', 0, 0, ${at.getTime()})`,
    );
    const child = (id: string, title: string) => ({
      id,
      title,
      kind: "chore" as const,
      description: "",
      productId: null,
      repository: null,
      source: "ui" as const,
      status: "todo" as const,
      createdAt: at,
      updatedAt: at,
    });
    const firstId = "0197c5b0-0000-7000-8000-0000000000c1";
    const secondId = "0197c5b0-0000-7000-8000-0000000000c2";
    createSqliteWorkItemRepository(db).approveSplit({
      parentId: parent,
      children: [
        {
          item: child(firstId, "First"),
          order: 1,
          dependsOn: [],
          criteria: [1],
        },
        {
          item: child(secondId, "Second"),
          order: 2,
          dependsOn: [1],
          criteria: [2],
        },
      ],
      change: {
        at,
        actor: "human",
        reason: "design_split",
        runId: "run-1",
        approval: { document: "design", digest: "digest-1" },
        run: { result: "succeeded", finishedAt: at, pauseReason: null },
      },
    });

    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-2",
      workItemId: firstId,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-2",
      startedAt: at,
    });
    db.run(sql`UPDATE runs SET cost_usd = 1.25 WHERE id = 'run-2'`);

    expect([
      await get(`/api/work-items/${parent}`),
      await get(`/api/work-items/${secondId}`),
    ]).toMatchObject([
      {
        status: "awaiting_children",
        splitParent: true,
        split: {
          runId: "run-1",
          approvedAt: at.toISOString(),
          approvedDigest: "digest-1",
        },
        parent: null,
        siblingBlocks: null,
        children: [
          {
            id: firstId,
            number: 2,
            title: "First",
            status: "todo",
            order: 1,
            blockedBy: [],
            deleted: false,
            costUsd: 1.25,
          },
          {
            id: secondId,
            number: 3,
            title: "Second",
            status: "todo",
            order: 2,
            blockedBy: [2],
            deleted: false,
            costUsd: 0,
          },
        ],
        childrenProgress: { done: 0, total: 2, stalled: false, trashed: false },
      },
      {
        splitParent: false,
        split: null,
        parent: {
          id: parent,
          number: 1,
          title: "Add a work item",
          status: "awaiting_children",
          order: 2,
        },
        siblingBlocks: {
          blockedBy: [
            {
              id: firstId,
              number: 2,
              title: "First",
              status: "todo",
              deleted: false,
              merged: false,
            },
          ],
          blocking: [],
        },
        children: [],
      },
    ]);
  });

  test("lists the latest run of an item", async () => {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      phase: "verifying",
      fixCount: 2,
      result: "failed",
      failureKind: "checks_failed",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-2",
      workItemId: id,
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T10:00:00.000Z"),
    });

    expect(await get("/api/work-items")).toMatchObject({
      items: [
        {
          run: {
            phase: "preparing",
            fixCount: 0,
            result: "running",
            failureKind: null,
            startedAt: "2026-12-04T10:00:00.000Z",
            prNumber: null,
            prUrl: null,
          },
        },
      ],
    });
  });

  test("numbers two added items 1 and 2", async () => {
    await addItem();
    await addItem();

    const list = z
      .object({ items: z.array(z.object({ number: z.number() })) })
      .parse(await get("/api/work-items"));

    expect(list.items.map((item) => item.number)).toEqual([1, 2]);
  });

  test("rejects an item against the rules", async () => {
    const response = await post({ title: " ", kind: "feature" });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: {
        errors: [{ field: "title", code: "required" }],
      },
    });
  });

  test("shows the edited title", async () => {
    const id = await addItem();

    await patch(id, { title: "Renamed" });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "Renamed",
    });
  });

  test("keeps the fields that were not sent", async () => {
    const id = await addItem();

    await patch(id, { kind: "bug" });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "Add a work item",
      description: "Why",
    });
  });

  test("returns 404 for an unknown item", async () => {
    const response = await patch("0192ce07-8c4f-7d66-afec-2482b5c9b03c", {
      title: "Renamed",
    });

    expect(response.status).toBe(404);
  });

  test("leaves a deleted item out of the list", async () => {
    const id = await addItem();

    await remove(id);

    expect(await get("/api/work-items")).toEqual({
      items: [],
      doneCount: 0,
      doneCountByProduct: {},
    });
  });

  test("moves a finished item from the list to the done list", async () => {
    const id = await addItem();
    db.update(workItems)
      .set({ status: "done" })
      .where(eq(workItems.id, id))
      .run();

    const pages = {
      list: await get("/api/work-items"),
      done: await get("/api/work-items/done"),
    };

    expect(pages).toMatchObject({
      list: { items: [], doneCount: 1 },
      done: { items: [{ id, status: "done" }], hasMore: false },
    });
  });

  test("returns 404 for the detail of a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await api.request(`/api/work-items/${id}`, {
      headers: HEADERS,
    });

    expect(response.status).toBe(404);
  });

  test("lists no runs for an item that has none", async () => {
    const id = await addItem();

    expect(await get(`/api/work-items/${id}/runs`)).toEqual({ items: [] });
  });

  test("returns 404 for the runs of a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await api.request(`/api/work-items/${id}/runs`, {
      headers: HEADERS,
    });

    expect(response.status).toBe(404);
  });

  test("does not edit a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await patch(id, { title: "Renamed" });

    expect(response.status).toBe(404);
  });

  test("returns 404 when deleting an item twice", async () => {
    const id = await addItem();
    await remove(id);

    const response = await remove(id);

    expect(response.status).toBe(404);
  });

  test("shows a restored item again", async () => {
    const id = await addItem();
    await remove(id);

    await restore(id);

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "Add a work item",
    });
  });

  test("moves an item in the list", async () => {
    const a = await addItem();
    const b = await addItem();
    const c = await addItem();

    await move(c, a);

    expect(await listIds()).toEqual([a, c, b]);
  });

  test("returns 409 when the anchor is deleted", async () => {
    const a = await addItem();
    const b = await addItem();
    await remove(a);

    const response = await move(b, a);

    expect(response.status).toBe(409);
  });

  test("returns 404 when the moved item is deleted", async () => {
    const a = await addItem();
    const b = await addItem();
    await remove(b);

    const response = await move(b, a);

    expect(response.status).toBe(404);
  });
});

// JSON の本文を送る。
function send(method: string, path: string, body: unknown) {
  return api.request(path, {
    method,
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function addProduct(name: string): Promise<string> {
  const added = await send("POST", "/api/products", { name });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

async function addRepository(
  productId: string,
  fullName: string,
): Promise<string> {
  const added = await send("POST", `/api/products/${productId}/repositories`, {
    githubId: `R_${fullName}`,
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

// 前提を作る操作が 204 を返したことを確かめる。違えば例外で止め、前提の失敗を確かめたい操作の失敗と取り違えないようにする。
function expectNoContent(response: Response): void {
  z.literal(204).parse(response.status);
}

// プロダクトを作ってリポジトリを登録し、外してから元に戻す。プロダクトの ID を返す。
async function removeAndRestore(fullName: string): Promise<string> {
  const id = await addProduct("ブログ");
  const repositoryId = await addRepository(id, fullName);
  expectNoContent(
    await api.request(`/api/products/${id}/repositories/${repositoryId}`, {
      method: "DELETE",
      headers: HEADERS,
    }),
  );
  expectNoContent(
    await send("POST", `/api/products/${id}/repositories/restore`, {
      githubId: `R_${fullName}`,
    }),
  );
  return id;
}

async function addItemOf(productId: string): Promise<string> {
  const added = await post({ title: "T", kind: "feature", productId });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

async function deleteProduct(id: string): Promise<void> {
  expectNoContent(
    await api.request(`/api/products/${id}`, {
      method: "DELETE",
      headers: HEADERS,
    }),
  );
}

type DeletedProduct = { readonly id: string; readonly repositoryId: string };

// プロダクトを作ってリポジトリを登録し、プロダクトを消す。
// リポジトリの行は、掃除までは残る。外す操作が、行がないから 404 になるのではないことを確かめるため。
async function addDeletedProduct(): Promise<DeletedProduct> {
  const id = await addProduct("ブログ");
  const repositoryId = await addRepository(id, "acme/blog-web");
  await deleteProduct(id);
  return { id, repositoryId };
}

async function fullNamesOf(id: string): Promise<string[]> {
  return z
    .object({ repositories: z.array(z.object({ fullName: z.string() })) })
    .parse(await get(`/api/products/${id}`))
    .repositories.map((repository) => repository.fullName);
}

describe("assembled product API", () => {
  test("rejects a second alive product with the same name", async () => {
    await addProduct("ブログ");

    const response = await send("POST", "/api/products", { name: "ブログ" });

    expect(response.status).toBe(409);
  });

  test("leaves a deleted product out of the list", async () => {
    const id = await addProduct("ブログ");

    await api.request(`/api/products/${id}`, {
      method: "DELETE",
      headers: HEADERS,
    });

    expect(await get("/api/products")).toEqual({ items: [] });
  });

  test("registers a removed repository again", async () => {
    const id = await removeAndRestore("acme/blog-web");

    expect(await fullNamesOf(id)).toEqual(["acme/blog-web"]);
  });

  test.each<[string, string, (product: DeletedProduct) => string, unknown]>([
    ["show", "GET", ({ id }) => `/api/products/${id}`, undefined],
    ["rename", "PATCH", ({ id }) => `/api/products/${id}`, { name: "日記" }],
    [
      "set the issue label",
      "PUT",
      ({ id }) => `/api/products/${id}/issue-label`,
      { prefix: "blog" },
    ],
    [
      "add a repository",
      "POST",
      ({ id }) => `/api/products/${id}/repositories`,
      { githubId: "R_acme/blog-api" },
    ],
    [
      "remove a repository",
      "DELETE",
      ({ id, repositoryId }) =>
        `/api/products/${id}/repositories/${repositoryId}`,
      undefined,
    ],
    [
      "restore a repository",
      "POST",
      ({ id }) => `/api/products/${id}/repositories/restore`,
      { githubId: "R_acme/blog-api" },
    ],
  ])(
    "returns 404 under a deleted product (%s)",
    async (_case, method, pathOf, body) => {
      const product = await addDeletedProduct();

      const response =
        body === undefined
          ? await api.request(pathOf(product), { method, headers: HEADERS })
          : await send(method, pathOf(product), body);

      expect({ status: response.status, body: await response.json() }).toEqual({
        status: 404,
        body: { error: "Not Found" },
      });
    },
  );

  test("asks to confirm removing a repository that a waiting item uses", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    await addItemOf(id);

    const response = await send(
      "DELETE",
      `/api/products/${id}/repositories/${repositoryId}`,
      {},
    );

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 409,
      body: { code: "confirm_required", workItemCount: 1 },
    });
  });

  test("checks GitHub again when restoring a repository", async () => {
    await removeAndRestore("acme/blog-web");

    expect(asked.byId).toBe(2);
  });

  test("lists the candidates with the time they were read", async () => {
    expect(await get("/api/github/repositories")).toMatchObject({
      items: [
        {
          githubId: "R_acme/blog-web",
          fullName: "acme/blog-web",
          isPrivate: false,
        },
      ],
      fetchedAt: expect.any(String),
    });
  });

  test("reads the candidates from the database within ten minutes", async () => {
    await get("/api/github/repositories");

    await get("/api/github/repositories");

    expect(asked.lists).toBe(1);
  });

  test("reads the candidates again on refresh", async () => {
    await get("/api/github/repositories");

    await get("/api/github/repositories?refresh=1");

    expect(asked.lists).toBe(2);
  });
});

// 拡張リポジトリを結ぶ。応答をそのまま返す。
async function setExtension(
  productId: string,
  fullName: string,
  ifEmpty = false,
): Promise<Response> {
  return send("PUT", `/api/products/${productId}/extension`, {
    githubId: `R_${fullName}`,
    ...(ifEmpty ? { ifEmpty } : {}),
  });
}

// 拡張リポジトリを外す。外すつもりのリポジトリの ID を送る。
async function clearExtension(
  productId: string,
  fullName: string,
): Promise<Response> {
  return send("DELETE", `/api/products/${productId}/extension`, {
    githubId: `R_${fullName}`,
  });
}

// 拡張リポジトリを新しく作る。応答をそのまま返す。
async function createExtensionRepository(
  productId: string,
  name: string,
): Promise<Response> {
  return send("POST", `/api/products/${productId}/extension/repository`, {
    name,
  });
}

async function extensionOf(id: string) {
  return z
    .object({
      extension: z.nullable(
        z.object({ fullName: z.string(), githubId: z.string() }),
      ),
    })
    .parse(await get(`/api/products/${id}`)).extension;
}

async function issueLabelOf(id: string) {
  return z
    .object({
      issueLabel: z.object({
        prefix: z.string().nullable(),
        name: z.string(),
        factoryPrefix: z.string(),
        suffix: z.string(),
        shared: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            repositories: z.array(z.string()),
          }),
        ),
      }),
    })
    .parse(await get(`/api/products/${id}`)).issueLabel;
}

describe("assembled issue label API", () => {
  test("shows the label of the factory for a product without a prefix", async () => {
    const id = await addProduct("ブログ");

    expect(await issueLabelOf(id)).toEqual({
      prefix: null,
      name: "afk-agent",
      factoryPrefix: "afk",
      suffix: "-agent",
      shared: [],
    });
  });

  test("shows the label of the product after its prefix is set", async () => {
    const id = await addProduct("ブログ");
    expectNoContent(
      await send("PUT", `/api/products/${id}/issue-label`, { prefix: "blog" }),
    );

    expect(await issueLabelOf(id)).toMatchObject({
      prefix: "blog",
      name: "blog-agent",
    });
  });

  test("shows the label of the factory again once the prefix is emptied", async () => {
    const id = await addProduct("ブログ");
    await send("PUT", `/api/products/${id}/issue-label`, { prefix: "blog" });
    expectNoContent(
      await send("PUT", `/api/products/${id}/issue-label`, { prefix: "" }),
    );

    expect(await issueLabelOf(id)).toMatchObject({
      prefix: null,
      name: "afk-agent",
    });
  });

  test("follows the prefix of the factory for a product without a prefix", async () => {
    const id = await addProduct("ブログ");
    await send("PATCH", "/api/factory/settings", { issueLabelPrefix: "team" });

    expect(await issueLabelOf(id)).toMatchObject({
      name: "team-agent",
      factoryPrefix: "team",
    });
  });

  test("rejects a prefix that breaks the rules and keeps the old one", async () => {
    const id = await addProduct("ブログ");
    await send("PUT", `/api/products/${id}/issue-label`, { prefix: "blog" });

    const response = await send("PUT", `/api/products/${id}/issue-label`, {
      prefix: "Blog",
    });

    expect({
      status: response.status,
      prefix: (await issueLabelOf(id)).prefix,
    }).toEqual({ status: 400, prefix: "blog" });
  });

  test("reads back the changes of the settings and the products that it made", async () => {
    const id = await addProduct("ブログ");
    await send("PATCH", "/api/factory/settings", { budgetUsd: 2.5 });
    await send("PATCH", `/api/products/${id}`, { name: "日記" });

    const response = await api.request("/api/setting-changes", {
      headers: HEADERS,
    });

    expect(
      z
        .object({
          items: z.array(
            z.object({
              scope: z.string(),
              key: z.string(),
              before: z.unknown(),
              after: z.unknown(),
              actor: z.string(),
              entry: z.string(),
            }),
          ),
        })
        .parse(await response.json())
        .items.map(({ scope, key, before, after, actor, entry }) => [
          scope,
          key,
          before,
          after,
          actor,
          entry,
        ]),
    ).toEqual([
      ["product", "name", "ブログ", "日記", "human", "api"],
      ["factory", "budgetUsd", 10, 2.5, "human", "api"],
      ["product", "added", null, "ブログ", "human", "api"],
    ]);
  });

  test("rejects a prefix of the factory that breaks the rules", async () => {
    const response = await send("PATCH", "/api/factory/settings", {
      issueLabelPrefix: "",
    });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: { errors: [{ field: "issueLabelPrefix", code: "required" }] },
    });
  });

  test("saves an update interval of the list, and keeps it when another one is rejected", async () => {
    await send("PATCH", "/api/factory/settings", {
      autoUpdateIntervalHours: 6,
    });

    const response = await send("PATCH", "/api/factory/settings", {
      autoUpdateIntervalHours: 2,
    });
    const factory = await api.request("/api/factory", { headers: HEADERS });

    expect({
      status: response.status,
      body: await response.json(),
      saved: z
        .object({
          settings: z.object({ autoUpdateIntervalHours: z.number() }),
        })
        .parse(await factory.json()).settings.autoUpdateIntervalHours,
    }).toEqual({
      status: 400,
      body: {
        errors: [{ field: "autoUpdateIntervalHours", code: "invalid_value" }],
      },
      saved: 6,
    });
  });

  test("lists the other product that shares a repository under the same label", async () => {
    const first = await addProduct("ブログ");
    const second = await addProduct("日記");
    await addRepository(first, "acme/web");
    await addRepository(second, "acme/web");

    expect((await issueLabelOf(first)).shared).toEqual([
      { id: second, name: "日記", repositories: ["acme/web"] },
    ]);
  });

  test("lists no product once the labels differ", async () => {
    const first = await addProduct("ブログ");
    const second = await addProduct("日記");
    await addRepository(first, "acme/web");
    await addRepository(second, "acme/web");
    await send("PUT", `/api/products/${second}/issue-label`, {
      prefix: "diary",
    });

    expect((await issueLabelOf(first)).shared).toEqual([]);
  });

  test("leaves a deleted product out of the shared list", async () => {
    const first = await addProduct("ブログ");
    const second = await addProduct("日記");
    await addRepository(first, "acme/web");
    await addRepository(second, "acme/web");
    await deleteProduct(second);

    expect((await issueLabelOf(first)).shared).toEqual([]);
  });
});

describe("assembled extension repository creation", () => {
  test("creates the repository, pushes the template and links it", async () => {
    const id = await addProduct("ブログ");

    const response = await createExtensionRepository(id, "acme/blog-kit");

    expect([
      response.status,
      await response.json(),
      createdRepositories.templates,
      await extensionOf(id),
    ]).toEqual([
      201,
      { fullName: "acme/blog-kit", templatePushed: true },
      ["acme/blog-kit"],
      { fullName: "acme/blog-kit", githubId: "R_acme/blog-kit" },
    ]);
  });

  test("creates nothing when the product already has an extension repository", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");

    const response = await createExtensionRepository(id, "acme/other-kit");

    expect([
      response.status,
      await response.json(),
      createdRepositories.created,
    ]).toEqual([409, { code: "extension_occupied" }, []]);
  });

  test("creates nothing for a name that is not a repository name", async () => {
    const id = await addProduct("ブログ");

    const response = await createExtensionRepository(id, "--public");

    expect([
      response.status,
      await response.json(),
      createdRepositories.created,
    ]).toEqual([
      400,
      { errors: [{ field: "name", code: "invalid_name" }] },
      [],
    ]);
  });

  test("answers 404 for a product that does not exist", async () => {
    const response = await createExtensionRepository(
      "0192ce07-8c4f-7d66-afec-2482b5c9b03c",
      "acme/blog-kit",
    );

    expect(response.status).toBe(404);
  });

  test("stops creating once the hourly bound is reached", async () => {
    const id = await addProduct("ブログ");
    const other = await addProduct("ストア");
    for (let index = 0; index < 5; index += 1) {
      await createExtensionRepository(
        index % 2 === 0 ? id : other,
        `acme/r${index}`,
      );
      await clearExtension(index % 2 === 0 ? id : other, `acme/r${index}`);
    }

    const response = await createExtensionRepository(id, "acme/one-more");

    expect([response.status, await response.json()]).toEqual([
      429,
      { code: "rate_limited", limit: 5 },
    ]);
  });
});

describe("assembled extension API", () => {
  test("shows the extension repository set on the product", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");

    expect(await extensionOf(id)).toEqual({
      fullName: "acme/blog-kit",
      githubId: "R_acme/blog-kit",
    });
  });

  test("shows no extension repository once it is cleared", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");
    expectNoContent(await clearExtension(id, "acme/blog-kit"));

    expect(await extensionOf(id)).toBeNull();
  });

  test("keeps a newer link when an old screen clears the earlier one", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");
    await setExtension(id, "acme/other-kit");

    await clearExtension(id, "acme/blog-kit");

    expect(await extensionOf(id)).toMatchObject({ fullName: "acme/other-kit" });
  });

  test("answers 409 when an old screen clears the earlier link", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");
    await setExtension(id, "acme/other-kit");

    const cleared = await clearExtension(id, "acme/blog-kit");

    expect(cleared.status).toBe(409);
  });

  test("does not replace a newer link when undoing a clear", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");
    await clearExtension(id, "acme/blog-kit");
    await setExtension(id, "acme/other-kit");

    const undone = await setExtension(id, "acme/blog-kit", true);

    expect(undone.status).toBe(409);
  });

  test("keeps the newer link when undoing a clear is refused", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/other-kit");

    await setExtension(id, "acme/blog-kit", true);

    expect(await extensionOf(id)).toMatchObject({ fullName: "acme/other-kit" });
  });

  test("links again when undoing a clear and nothing is linked", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");
    await clearExtension(id, "acme/blog-kit");

    expectNoContent(await setExtension(id, "acme/blog-kit", true));

    expect(await extensionOf(id)).toMatchObject({ fullName: "acme/blog-kit" });
  });

  test("refuses to register the extension repository as a work repository", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-web");

    const added = await send("POST", `/api/products/${id}/repositories`, {
      githubId: "R_acme/blog-web",
    });

    expect(await added.json()).toEqual({
      errors: [{ field: "repository", code: "registered_as_extension" }],
    });
  });

  test("refuses to set a work repository as the extension repository", async () => {
    const id = await addProduct("ブログ");
    await addRepository(id, "acme/blog-web");

    const set = await setExtension(id, "acme/blog-web");

    expect(await set.json()).toEqual({
      errors: [{ field: "extension", code: "registered_as_work_repository" }],
    });
  });

  test("keeps the extension repository of a deleted product from work registration", async () => {
    const id = await addProduct("ブログ");
    const other = await addProduct("ストア");
    await setExtension(id, "acme/blog-web");
    await deleteProduct(id);

    const added = await send("POST", `/api/products/${other}/repositories`, {
      githubId: "R_acme/blog-web",
    });

    expect(added.status).toBe(400);
  });

  test("keeps the extension repository when the product is restored", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-kit");
    await deleteProduct(id);
    expectNoContent(await send("POST", `/api/products/${id}/restore`, {}));

    expect(await extensionOf(id)).toMatchObject({ fullName: "acme/blog-kit" });
  });

  test("leaves the extension repository out of the work candidates", async () => {
    const id = await addProduct("ブログ");
    await setExtension(id, "acme/blog-web");

    expect(await get("/api/github/repositories")).toMatchObject({ items: [] });
  });

  test("leaves the work repository out of the extension candidates", async () => {
    const id = await addProduct("ブログ");
    await addRepository(id, "acme/blog-web");

    expect(await get("/api/github/repositories?for=extension")).toMatchObject({
      items: [],
    });
  });

  test("offers a work repository as a work candidate", async () => {
    const id = await addProduct("ブログ");
    await addRepository(id, "acme/blog-web");

    expect(await get("/api/github/repositories")).toMatchObject({
      items: [{ fullName: "acme/blog-web" }],
    });
  });
});

describe("assembled repository check API", () => {
  test("checks the repository again on request", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/repository-check`,
      {},
    );

    expect(response.status).toBe(204);
  });

  test("does not check the repository of another product", async () => {
    const id = await addProduct("ブログ");
    const otherId = await addProduct("メモ");
    const repositoryId = await addRepository(otherId, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/repository-check`,
      {},
    );

    expect(response.status).toBe(404);
  });
});

describe("assembled work item product API", () => {
  test("rejects an item for a deleted product", async () => {
    const productId = await addProduct("ブログ");
    await deleteProduct(productId);

    const response = await post({ title: "T", kind: "feature", productId });

    expect(await response.json()).toEqual({
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("shows the product of an added item", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({ productId });
  });

  test("shows an item of a deleted product as undecided", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);
    await deleteProduct(productId);

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({
      productId: null,
    });
  });

  test("keeps an item undecided after the product is restored once it was set undecided", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);
    await deleteProduct(productId);
    expectNoContent(await patch(itemId, { productId: null }));
    expectNoContent(
      await send("POST", `/api/products/${productId}/restore`, {}),
    );

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({
      productId: null,
    });
  });

  test("shows the product again after the product is restored", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);
    await deleteProduct(productId);
    expectNoContent(
      await send("POST", `/api/products/${productId}/restore`, {}),
    );

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({ productId });
  });
});

// 原因のタスクの列を読む。
function causeOf(id: string): string | null | undefined {
  return db
    .select({ causedBy: workItems.causedByWorkItemId })
    .from(workItems)
    .where(eq(workItems.id, id))
    .get()?.causedBy;
}

async function addBug(body: Record<string, unknown> = {}): Promise<string> {
  const added = await post({ title: "A defect", kind: "bug", ...body });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

describe("assembled work item cause API", () => {
  test("adds a bug with the item that caused it", async () => {
    const causeId = await addItem();

    const id = await addBug({ causedBy: causeId });

    expect(causeOf(id)).toBe(causeId);
  });

  test("adds a bug without a cause when it is left out", async () => {
    const id = await addBug();

    expect(causeOf(id)).toBeNull();
  });

  test("rejects a cause that is not an item", async () => {
    const response = await post({
      title: "A defect",
      kind: "bug",
      causedBy: "0192ce07-8c4f-7d66-afec-2482b5c9b03c",
    });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: { errors: [{ field: "causedBy", code: "invalid_value" }] },
    });
  });

  test("rejects a cause that is not an id", async () => {
    const response = await post({
      title: "A defect",
      kind: "bug",
      causedBy: "12",
    });

    expect(response.status).toBe(400);
  });

  test("rejects a cause on an item that is not a bug", async () => {
    const causeId = await addItem();

    const response = await post({
      title: "T",
      kind: "feature",
      causedBy: causeId,
    });

    expect(await response.json()).toEqual({
      errors: [{ field: "causedBy", code: "invalid_value" }],
    });
  });

  test("rejects a deleted item as the cause", async () => {
    const causeId = await addItem();
    await remove(causeId);

    const response = await post({
      title: "A defect",
      kind: "bug",
      causedBy: causeId,
    });

    expect(response.status).toBe(400);
  });

  test("shows the cause on the detail of a bug", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      cause: {
        id: causeId,
        number: 1,
        title: "Add a work item",
        status: "todo",
      },
    });
  });

  test("shows the bugs on the detail of the cause, oldest first", async () => {
    const causeId = await addItem();
    const first = await addBug({ title: "First", causedBy: causeId });
    const second = await addBug({ title: "Second", causedBy: causeId });

    expect(await get(`/api/work-items/${causeId}`)).toMatchObject({
      defects: [
        { id: first, number: 2, title: "First" },
        { id: second, number: 3, title: "Second" },
      ],
    });
  });

  test("shows no cause after the cause was deleted", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });
    await remove(causeId);

    expect(await get(`/api/work-items/${id}`)).toMatchObject({ cause: null });
  });

  test("shows no bug that was deleted on the detail of the cause", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });
    await remove(id);

    expect(await get(`/api/work-items/${causeId}`)).toMatchObject({
      defects: [],
      postMerge: null,
      images: [],
      imageFailures: [],
    });
  });

  test("sets the cause of a bug by an edit", async () => {
    const causeId = await addItem();
    const id = await addBug();

    expectNoContent(await patch(id, { causedBy: causeId }));

    expect(causeOf(id)).toBe(causeId);
  });

  test("removes the cause by an edit with null", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });

    expectNoContent(await patch(id, { causedBy: null }));

    expect(causeOf(id)).toBeNull();
  });

  test("rejects the item itself as its cause", async () => {
    const id = await addBug();

    const response = await patch(id, { causedBy: id });

    expect(await response.json()).toEqual({
      errors: [{ field: "causedBy", code: "invalid_value" }],
    });
  });

  test("locks changing a bug to another kind while it keeps a visible cause", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });

    const response = await patch(id, { kind: "feature" });

    expect(await response.json()).toEqual({
      errors: [{ field: "causedBy", code: "locked" }],
    });
  });

  test("changes a bug to another kind and clears a cause that was deleted", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });
    expectNoContent(await remove(causeId));

    expectNoContent(await patch(id, { kind: "feature" }));

    expect(causeOf(id)).toBeNull();
  });

  test("changes a bug to another kind when the cause is removed with it", async () => {
    const causeId = await addItem();
    const id = await addBug({ causedBy: causeId });

    expectNoContent(await patch(id, { kind: "feature", causedBy: null }));

    expect(causeOf(id)).toBeNull();
  });
});

// リポジトリを3つ持つプロダクトを作る。
// 1つを外しても2つ残り、選んでいないときに実際に使うリポジトリが決まらないようにするため。
async function addProductWithRepositories(
  name: string,
): Promise<{ readonly id: string; readonly webId: string }> {
  const id = await addProduct(name);
  await addRepository(id, "acme/api");
  await addRepository(id, "acme/docs");
  const webId = await addRepository(id, "acme/web");
  return { id, webId };
}

async function addItemWith(
  productId: string,
  repository: string,
): Promise<string> {
  const added = await post({
    title: "T",
    kind: "feature",
    productId,
    repository,
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

async function removeRepositoryOf(
  productId: string,
  repositoryId: string,
): Promise<void> {
  expectNoContent(
    await send(
      "DELETE",
      `/api/products/${productId}/repositories/${repositoryId}`,
      { confirmed: true },
    ),
  );
}

async function repositoryOf(itemId: string): Promise<string | null> {
  return z
    .object({ repository: z.string().nullable() })
    .parse(await get(`/api/work-items/${itemId}`)).repository;
}

describe("assembled work item repository API", () => {
  test("shows the chosen repository of an added item", async () => {
    const product = await addProductWithRepositories("ブログ");
    const itemId = await addItemWith(product.id, "acme/web");

    expect(await repositoryOf(itemId)).toBe("acme/web");
  });

  test("shows no repository once the chosen one is removed from the product", async () => {
    const product = await addProductWithRepositories("ブログ");
    const itemId = await addItemWith(product.id, "acme/web");
    await removeRepositoryOf(product.id, product.webId);

    expect(await repositoryOf(itemId)).toBeNull();
  });

  test("shows the chosen repository again once it is restored", async () => {
    const product = await addProductWithRepositories("ブログ");
    const itemId = await addItemWith(product.id, "acme/web");
    await removeRepositoryOf(product.id, product.webId);
    expectNoContent(
      await send("POST", `/api/products/${product.id}/repositories/restore`, {
        githubId: "R_acme/web",
      }),
    );

    expect(await repositoryOf(itemId)).toBe("acme/web");
  });

  test("drops the repository when the product changes", async () => {
    const blog = await addProductWithRepositories("ブログ");
    const notes = await addProductWithRepositories("メモ");
    const itemId = await addItemWith(blog.id, "acme/web");
    expectNoContent(await patch(itemId, { productId: notes.id }));

    expect(await repositoryOf(itemId)).toBeNull();
  });

  test("lists the products with their repositories", async () => {
    const id = await addProduct("ブログ");
    await addRepository(id, "acme/web");
    await addRepository(id, "acme/api");

    expect(await get("/api/products")).toEqual({
      items: [{ id, name: "ブログ", repositories: ["acme/api", "acme/web"] }],
    });
  });
});

describe("assembled factory API", () => {
  test("shows a settings change in the factory state", async () => {
    await api.request("/api/factory/settings", {
      method: "PATCH",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({
        autoRun: true,
        keepAwake: false,
        reviewBacklogLimit: 5,
        parallelRuns: 2,
      }),
    });

    const factory = await get("/api/factory");

    expect(factory).toMatchObject({
      settings: {
        autoRun: true,
        keepAwake: false,
        reviewBacklogLimit: 5,
        parallelRuns: 2,
      },
    });
  });

  test("saves the tidied commit signature, and records the values of the change and of the way back to the default", async () => {
    const { defaultCommitSignature } = z
      .object({ defaultCommitSignature: z.string() })
      .parse(await get("/api/factory"));

    await send("PATCH", "/api/factory/settings", {
      commitSignature: "\r\nMade by A  \r\n\r\n\r\nBy: B\r\n",
    });
    const changed = await get("/api/factory");
    await send("PATCH", "/api/factory/settings", {
      commitSignature: defaultCommitSignature,
    });

    const signature = "Made by A\n\nBy: B";
    expect({
      changed,
      restored: await get("/api/factory"),
      history: await get("/api/setting-changes"),
    }).toMatchObject({
      changed: { settings: { commitSignature: signature } },
      restored: { settings: { commitSignature: defaultCommitSignature } },
      history: {
        items: [
          {
            key: "commitSignature",
            before: signature,
            after: defaultCommitSignature,
          },
          {
            key: "commitSignature",
            before: defaultCommitSignature,
            after: signature,
          },
        ],
      },
    });
  });

  test.each([
    ["only spaces", " \n", { code: "required" }],
    ["a long line", "x".repeat(101), { code: "line_too_long", max: 100 }],
    ["too many lines", "a\n".repeat(11), { code: "too_many_lines", max: 10 }],
    ["a tab", "a\tb", { code: "unusable_character" }],
    ["a closing word", "fixes GH-12", { code: "closing_reference" }],
    [
      "a co-author without brackets",
      "Co-Authored-By: A a@b.example",
      { code: "malformed_co_author" },
    ],
    ["not a string", 1, { code: "invalid_value" }],
  ])(
    "refuses to save a commit signature that breaks the rules (%s)",
    async (_case, commitSignature, error) => {
      const response = await send("PATCH", "/api/factory/settings", {
        commitSignature,
      });

      expect({
        status: response.status,
        body: await response.json(),
        history: await get("/api/setting-changes"),
      }).toMatchObject({
        status: 400,
        body: { errors: [{ field: "commitSignature", ...error }] },
        history: { items: [] },
      });
    },
  );

  test("pauses a running work item", async () => {
    const id = await addRunningItem();

    await action(id, "pause");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "paused",
    });
  });

  test("counts the paused work items in the factory state", async () => {
    await action(await addRunningItem(), "pause");

    expect(await get("/api/factory")).toMatchObject({ pausedCount: 1 });
  });

  test("records the resume request on the paused run", async () => {
    const id = await addRunningItem();
    await action(id, "pause");

    await action(id, "resume");

    expect(
      createSqliteRunRepository(db).findById("run-1")?.resumeRequestedAt,
    ).toBeInstanceOf(Date);
  });

  test("refuses to resume a work item that is not paused", async () => {
    const id = await addRunningItem();

    const response = await action(id, "resume");

    expect(response.status).toBe(409);
  });

  test("cancels a running work item", async () => {
    const id = await addRunningItem();

    await action(id, "cancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "canceled",
    });
  });

  test("schedules the cleanup of a canceled run", async () => {
    await action(await addRunningItem(), "cancel");

    expect(createSqliteRunCleanupRepository(db).take("run-1")).toMatchObject({
      runId: "run-1",
      removeRunFolder: false,
    });
  });

  test("refuses to cancel a work item in review", async () => {
    const id = await addRunningItem();
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();

    const response = await action(id, "cancel");

    expect(response.status).toBe(409);
  });

  test("returns a canceled work item to paused on undo", async () => {
    const id = await addRunningItem();
    await action(id, "cancel");

    await action(id, "uncancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "paused",
    });
  });

  test("tells that a work item was canceled mid run", async () => {
    const id = await addRunningItem();

    await action(id, "cancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      canceledMidRun: true,
      commentIntake: null,
      commentIntakeResumesAt: null,
      pullRequestConflicting: false,
    });
  });

  test("tells when a canceled work item finished", async () => {
    const id = await addRunningItem();
    await action(id, "cancel");
    const stored = db
      .select({ at: workItems.finishedAt })
      .from(workItems)
      .where(eq(workItems.id, id))
      .get();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      finishedAt: stored?.at?.toISOString(),
    });
  });

  test("refuses to undo a cancel whose cleanup was taken", async () => {
    const id = await addRunningItem();
    await action(id, "cancel");
    createSqliteRunCleanupRepository(db).take("run-1");

    const response = await action(id, "uncancel");

    expect(response.status).toBe(409);
  });

  test("returns a failed work item to todo on retry", async () => {
    const id = await addItem();
    db.update(workItems)
      .set({ status: "failed" })
      .where(eq(workItems.id, id))
      .run();

    await api.request(`/api/work-items/${id}/retry`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: "{}",
    });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "todo",
    });
  });
});

describe("assembled close-and-retry API", () => {
  // PR を作った実行を持つ、確認待ちのタスクを足す。
  async function addInReviewItem(): Promise<string> {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      startSha: "a".repeat(40),
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function closeAndRetry(id: string, body: unknown) {
    return api.request(`/api/work-items/${id}/close-and-retry`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  test("closes the pull request and returns the item to todo", async () => {
    const id = await addInReviewItem();

    const response = await closeAndRetry(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([
      response.status,
      closedPullRequests,
      await get(`/api/work-items/${id}`),
    ]).toEqual([204, [7], expect.objectContaining({ status: "todo" })]);
  });

  test("keeps the close reason on the run that made the pull request", async () => {
    const id = await addInReviewItem();

    await closeAndRetry(id, { reason: "approach", prNumber: 7 });

    expect(await get(`/api/work-items/${id}/runs`)).toEqual({
      items: [
        expect.objectContaining({ id: "run-1", closeReason: "approach" }),
      ],
    });
  });

  test("answers 503 and keeps the item in review when gh cannot close the pull request", async () => {
    const id = await addInReviewItem();
    closeSucceeds = false;

    const response = await closeAndRetry(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([
      response.status,
      await response.json(),
      await get(`/api/work-items/${id}`),
    ]).toEqual([
      503,
      { code: "close_failed" },
      expect.objectContaining({ status: "in_review" }),
    ]);
  });

  test("answers 409 and closes nothing for a pull request other than the confirmed one", async () => {
    const id = await addInReviewItem();

    const response = await closeAndRetry(id, {
      reason: "approach",
      prNumber: 8,
    });

    expect([
      response.status,
      await response.json(),
      closedPullRequests,
    ]).toEqual([409, { error: "Conflict", reason: "pr_changed" }, []]);
  });

  test("answers 409 when the pull request was already closed on GitHub", async () => {
    const id = await addInReviewItem();
    pullRequestState = "closed";

    const response = await closeAndRetry(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "conflict" },
    ]);
  });

  test("answers 409 for an item that is not in review", async () => {
    const id = await addItem();

    const response = await closeAndRetry(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "not_closable" },
    ]);
  });
});

describe("assembled close-and-cancel API", () => {
  // PR を作った実行を持つ、確認待ちのタスクを足す。
  async function addInReviewItem(): Promise<string> {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      startSha: "a".repeat(40),
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function closeAndCancel(id: string, body: unknown) {
    return api.request(`/api/work-items/${id}/close-and-cancel`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  test("closes the pull request and cancels the item", async () => {
    const id = await addInReviewItem();

    const response = await closeAndCancel(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([
      response.status,
      closedPullRequests,
      await get(`/api/work-items/${id}`),
    ]).toEqual([204, [7], expect.objectContaining({ status: "canceled" })]);
  });

  test("keeps the close reason on the run that made the pull request", async () => {
    const id = await addInReviewItem();

    await closeAndCancel(id, { reason: "approach", prNumber: 7 });

    expect(await get(`/api/work-items/${id}/runs`)).toEqual({
      items: [
        expect.objectContaining({ id: "run-1", closeReason: "approach" }),
      ],
    });
  });

  test("answers 503 and keeps the item in review when gh cannot close the pull request", async () => {
    const id = await addInReviewItem();
    closeSucceeds = false;

    const response = await closeAndCancel(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([
      response.status,
      await response.json(),
      await get(`/api/work-items/${id}`),
    ]).toEqual([
      503,
      { code: "close_failed" },
      expect.objectContaining({ status: "in_review" }),
    ]);
  });

  test("answers 409 and closes nothing for a pull request other than the confirmed one", async () => {
    const id = await addInReviewItem();

    const response = await closeAndCancel(id, {
      reason: "approach",
      prNumber: 8,
    });

    expect([
      response.status,
      await response.json(),
      closedPullRequests,
    ]).toEqual([409, { error: "Conflict", reason: "pr_changed" }, []]);
  });

  test("answers 409 for an item that is not in review", async () => {
    const id = await addItem();

    const response = await closeAndCancel(id, {
      reason: "approach",
      prNumber: 7,
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "not_closable" },
    ]);
  });
});

describe("assembled CI files API", () => {
  // タスクを足し、CI のファイルの変更で止めた実行を持つ一時停止にする。
  async function addHeldItem(): Promise<string> {
    const id = await addItem();
    const at = new Date("2026-12-06T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: HELD_RUN_ID,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
    });
    createSqliteRunRepository(db).update(HELD_RUN_ID, {
      startSha: "a".repeat(40),
      phase: "publishing",
      result: "paused",
      pauseReason: "ci_files_changed",
      pausedAt: at,
      heldSha: HELD_HEAD,
      heldAt: at,
    });
    db.update(workItems)
      .set({ status: "paused" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function approve(id: string, head: string) {
    return api.request(
      `/api/work-items/${id}/runs/${HELD_RUN_ID}/push-approval`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ head }),
      },
    );
  }

  test("lists the CI files of the held run", async () => {
    const id = await addHeldItem();

    expect(
      await get(`/api/work-items/${id}/runs/${HELD_RUN_ID}/ci-files`),
    ).toMatchObject({
      head: HELD_HEAD,
      files: [{ path: ".github/workflows/ci.yml", change: "modified" }],
      omitted: 0,
    });
  });

  test("returns the content of a held file", async () => {
    const id = await addHeldItem();

    expect(
      await get(
        `/api/work-items/${id}/runs/${HELD_RUN_ID}/ci-files/content?path=.github%2Fworkflows%2Fci.yml&head=${HELD_HEAD}`,
      ),
    ).toEqual({
      kind: "text",
      before: "on: push\n",
      after: "on: pull_request\n",
    });
  });

  test("records the approved commit", async () => {
    const id = await addHeldItem();

    await approve(id, HELD_HEAD);

    expect(
      createSqliteRunRepository(db).findById(HELD_RUN_ID)?.pushAllowedSha,
    ).toBe(HELD_HEAD);
  });

  test("returns 409 for a commit the screen did not show", async () => {
    const id = await addHeldItem();

    expect((await approve(id, "c".repeat(40))).status).toBe(409);
  });
});

describe("assembled design approval API", () => {
  const DESIGN = {
    runId: HELD_RUN_ID,
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: ["src/list.ts"],
    openQuestions: [],
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: new Date("2026-12-06T09:05:00.000Z"),
  };

  // タスクを足し、設計を書いた後の門で止めた実行を持つ一時停止にする。
  async function addWaitingItem(): Promise<string> {
    const id = await addItem();
    const at = new Date("2026-12-06T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: HELD_RUN_ID,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
      pattern: "design_first",
    });
    createSqliteRunRepository(db).update(HELD_RUN_ID, {
      startSha: "a".repeat(40),
      phase: "designing",
      result: "paused",
      pauseReason: "design_review",
      pausedAt: at,
    });
    createSqliteRunDesignRepository(db).record(DESIGN);
    db.update(workItems)
      .set({ status: "paused" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function approve(id: string, digest: string) {
    return api.request(
      `/api/work-items/${id}/runs/${HELD_RUN_ID}/design-approval`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ digest }),
      },
    );
  }

  const shownDigest = () =>
    createSqliteRunDesignRepository(db).findByRun(HELD_RUN_ID)?.digest ?? "";

  test("records the approval of the digest that the person saw", async () => {
    const id = await addWaitingItem();

    await approve(id, shownDigest());

    expect(
      createSqliteRunDesignRepository(db).findByRun(HELD_RUN_ID)
        ?.approvedDigest,
    ).toBe(shownDigest());
  });

  test("asks the run to resume, and keeps the item paused", async () => {
    const id = await addWaitingItem();

    await approve(id, shownDigest());

    expect([
      createSqliteRunRepository(db).findById(HELD_RUN_ID)?.resumeRequestedAt,
      await get(`/api/work-items/${id}`),
    ]).toEqual([
      expect.any(Date),
      expect.objectContaining({ status: "paused" }),
    ]);
  });

  test("returns 409 for a digest that the screen did not show, and writes nothing", async () => {
    const id = await addWaitingItem();

    const response = await approve(id, "e".repeat(64));

    expect([
      response.status,
      createSqliteRunDesignRepository(db).findByRun(HELD_RUN_ID)?.approvedAt,
    ]).toEqual([409, null]);
  });

  function resume(id: string) {
    return api.request(`/api/work-items/${id}/resume`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: "{}",
    });
  }

  // 承認のない設計の門に「再開」を押しても、何も書かない。承認の節と確認待ちの数が、そのまま残る。
  test("refuses a plain resume of the gate with 409", async () => {
    const id = await addWaitingItem();

    expect((await resume(id)).status).toBe(409);
  });

  test("leaves the gate as it was after a plain resume", async () => {
    const id = await addWaitingItem();

    await resume(id);

    expect([
      createSqliteRunRepository(db).findById(HELD_RUN_ID)?.resumeRequestedAt,
      db.select().from(workItemStatusChanges).all(),
    ]).toEqual([null, []]);
  });

  test("accepts a plain resume once the design is approved", async () => {
    const id = await addWaitingItem();
    await approve(id, shownDigest());

    expect((await resume(id)).status).toBe(204);
  });
});

describe("assembled design redo API", () => {
  const DESIGN = {
    runId: HELD_RUN_ID,
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: ["src/list.ts"],
    openQuestions: [],
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: new Date("2026-12-06T09:05:00.000Z"),
  };

  // タスクを足し、設計を書いた後の門で止めた実行を持つ一時停止にする。
  async function addWaitingItem(): Promise<string> {
    const id = await addItem();
    const at = new Date("2026-12-06T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: HELD_RUN_ID,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
      pattern: "design_first",
    });
    createSqliteRunRepository(db).update(HELD_RUN_ID, {
      startSha: "a".repeat(40),
      phase: "designing",
      result: "paused",
      pauseReason: "design_review",
      pausedAt: at,
    });
    createSqliteRunDesignRepository(db).record(DESIGN);
    db.update(workItems)
      .set({ status: "paused" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function redo(id: string, body: unknown) {
    return api.request(
      `/api/work-items/${id}/runs/${HELD_RUN_ID}/design-redo`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
  }

  const shownDigest = () =>
    createSqliteRunDesignRepository(db).findByRun(HELD_RUN_ID)?.digest ?? "";

  test("answers 200 and adds a run that redoes the design", async () => {
    const id = await addWaitingItem();

    const response = await redo(id, {
      digest: shownDigest(),
      note: "Keep the API",
    });

    expect([
      response.status,
      createSqliteRunRepository(db).listByWorkItem(id).length,
    ]).toEqual([200, 2]);
  });

  test("lists the note with the new run and marks the old run as redone", async () => {
    const id = await addWaitingItem();
    await redo(id, { digest: shownDigest(), note: "Keep the API" });

    expect(
      z
        .object({
          items: z.array(
            z.object({
              result: z.string(),
              designRedone: z.boolean(),
              designRedo: z.object({ note: z.string() }).nullable(),
            }),
          ),
        })
        .parse(await get(`/api/work-items/${id}/runs`)).items,
    ).toEqual([
      {
        result: "paused",
        designRedone: false,
        designRedo: { note: "Keep the API" },
      },
      { result: "canceled", designRedone: true, designRedo: null },
    ]);
  });

  test("keeps the item paused", async () => {
    const id = await addWaitingItem();

    await redo(id, { digest: shownDigest(), note: "Keep the API" });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "paused",
    });
  });

  test("answers 400 for a note of spaces only", async () => {
    const id = await addWaitingItem();

    const response = await redo(id, { digest: shownDigest(), note: " " });

    expect([response.status, await response.json()]).toEqual([
      400,
      { errors: [{ field: "note", code: "required" }] },
    ]);
  });

  test("answers 400 for a note of invisible characters only, as for an empty note", async () => {
    const id = await addWaitingItem();

    const response = await redo(id, {
      digest: shownDigest(),
      note: " \u200B\u202E\u{E0041} ",
    });

    expect([response.status, await response.json()]).toEqual([
      400,
      { errors: [{ field: "note", code: "required" }] },
    ]);
  });

  test("adds no run for a note of invisible characters only", async () => {
    const id = await addWaitingItem();

    await redo(id, { digest: shownDigest(), note: "\u200B" });

    expect(createSqliteRunRepository(db).listByWorkItem(id).length).toBe(1);
  });

  test("answers 400 for a body with another field", async () => {
    const id = await addWaitingItem();

    expect(
      (await redo(id, { digest: shownDigest(), note: "x", extra: 1 })).status,
    ).toBe(400);
  });

  test("answers 409 for a digest that the screen did not show, and adds no run", async () => {
    const id = await addWaitingItem();

    const response = await redo(id, { digest: "e".repeat(64), note: "x" });

    expect([
      response.status,
      createSqliteRunRepository(db).listByWorkItem(id).length,
    ]).toEqual([409, 1]);
  });

  test("answers 409 with the reason and keeps the run at the gate when the limits are too low for another design", async () => {
    const id = await addWaitingItem();
    await api.request("/api/factory/settings", {
      method: "PATCH",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ budgetUsd: 0.5 }),
    });

    const response = await redo(id, { digest: shownDigest(), note: "x" });

    expect([
      response.status,
      await response.json(),
      createSqliteRunRepository(db).findById(HELD_RUN_ID)?.result,
    ]).toEqual([
      409,
      { error: "Conflict", reason: "design_unaffordable" },
      "paused",
    ]);
  });

  test("answers 404 for an item that does not exist", async () => {
    await addWaitingItem();

    const response = await api.request(
      `/api/work-items/0192ce07-0000-7000-8000-000000000000/runs/${HELD_RUN_ID}/design-redo`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ digest: "e".repeat(64), note: "x" }),
      },
    );

    expect(response.status).toBe(404);
  });

  test("answers 409 for the third redo in one flow", async () => {
    const id = await addWaitingItem();
    // 1回目と2回目のやり直し。そのたびに、止めた実行を、新しい実行で置き換える。
    const runs = createSqliteRunRepository(db);
    let gate = HELD_RUN_ID;
    for (const n of [2, 3]) {
      const response = await api.request(
        `/api/work-items/${id}/runs/${gate}/design-redo`,
        {
          method: "POST",
          headers: { ...HEADERS, "Content-Type": "application/json" },
          body: JSON.stringify({
            digest:
              createSqliteRunDesignRepository(db).findByRun(gate)?.digest ?? "",
            note: `Round ${n}`,
          }),
        },
      );
      expect(response.status).toBe(200);
      const [next] = runs.listByWorkItem(id);
      gate = next?.id ?? "";
      runs.update(gate, {
        result: "paused",
        pauseReason: "design_review",
        resumeRequestedAt: null,
      });
      createSqliteRunDesignRepository(db).record({
        ...DESIGN,
        runId: gate,
        summary: `Design ${n}`,
      });
    }

    const response = await api.request(
      `/api/work-items/${id}/runs/${gate}/design-redo`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({
          digest:
            createSqliteRunDesignRepository(db).findByRun(gate)?.digest ?? "",
          note: "One more",
        }),
      },
    );

    expect(response.status).toBe(409);
  });
});

describe("assembled setup API", () => {
  // 登録したリポジトリごとに、初期設定のタスクが終わっていないかを返す。
  async function setupInProgressOf(productId: string) {
    return z
      .object({
        repositories: z.array(
          z.object({ fullName: z.string(), setupInProgress: z.boolean() }),
        ),
      })
      .parse(await get(`/api/products/${productId}`))
      .repositories.map((repository) => [
        repository.fullName,
        repository.setupInProgress,
      ]);
  }

  test("tells on the product which repository has an unfinished setup item", async () => {
    const productId = await addProduct("ブログ");
    await addRepository(productId, "acme/blog-web");
    await addRepository(productId, "acme/blog-api");
    await post({
      title: "acme/blog-api の初期設定",
      kind: "setup",
      description: "",
      productId,
      repository: "acme/blog-api",
    });

    expect(await setupInProgressOf(productId)).toEqual([
      ["acme/blog-api", true],
      ["acme/blog-web", false],
    ]);
  });

  test("adds a work item of the setup kind", async () => {
    const added = await post({
      title: "acme/web の初期設定",
      kind: "setup",
      description: "",
    });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      kind: "setup",
    });
  });

  test.each([
    ["to the setup kind", "chore", "setup"],
    ["from the setup kind", "setup", "chore"],
  ])("refuses to change the kind %s", async (_case, from, to) => {
    const added = await post({ title: "Item", kind: from, description: "" });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    const response = await api.request(`/api/work-items/${id}`, {
      method: "PATCH",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: to }),
    });

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({
      status: 400,
      body: { errors: [{ field: "kind", code: "locked" }] },
    });
  });
});

describe("assembled change request API", () => {
  // タスクを足し、PR を作った実行を持つ確認待ちにする。
  async function addInReviewItem(): Promise<string> {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function requestChanges(id: string, body: unknown) {
    return api.request(`/api/work-items/${id}/change-request`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function withdraw(id: string) {
    return api.request(`/api/work-items/${id}/change-request`, {
      method: "DELETE",
      headers: HEADERS,
    });
  }

  test("answers 204 when it queues a request", async () => {
    const id = await addInReviewItem();

    expect((await requestChanges(id, { content: "Fix it" })).status).toBe(204);
  });

  test("shows the queued request on the item", async () => {
    const id = await addInReviewItem();

    await requestChanges(id, { content: "  Fix it  " });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      changeRequest: {
        entries: [{ id: expect.any(String), kind: "screen", body: "Fix it" }],
        requestedAt: expect.any(String),
      },
    });
  });

  test("stores the request for the run that created the pull request", async () => {
    const id = await addInReviewItem();

    await requestChanges(id, { content: "Fix it" });

    expect(
      db.values(sql`SELECT origin_run_id, run_id FROM change_requests`),
    ).toEqual([["run-1", null]]);
  });

  test("stores the text as one screen entry", async () => {
    const id = await addInReviewItem();

    await requestChanges(id, { content: "Fix it" });

    expect(
      db.values(sql`SELECT position, kind, body FROM change_request_entries`),
    ).toEqual([[0, "screen", "Fix it"]]);
  });

  test("answers 204 when a request is already queued", async () => {
    const id = await addInReviewItem();
    await requestChanges(id, { content: "Fix it" });

    const response = await requestChanges(id, { content: "Fix it too" });

    expect(response.status).toBe(204);
  });

  test("adds the second text to the queued request as another screen entry", async () => {
    const id = await addInReviewItem();
    await requestChanges(id, { content: "Fix it" });

    await requestChanges(id, { content: "Fix it too" });

    expect(
      db.values(
        sql`SELECT position, kind, body FROM change_request_entries ORDER BY position`,
      ),
    ).toEqual([
      [0, "screen", "Fix it"],
      [1, "screen", "Fix it too"],
    ]);
  });

  test("keeps one request when a second text is added to the queued one", async () => {
    const id = await addInReviewItem();
    await requestChanges(id, { content: "Fix it" });

    await requestChanges(id, { content: "Fix it too" });

    expect(db.values(sql`SELECT count(*) FROM change_requests`)).toEqual([[1]]);
  });

  test("answers 409 with a reason for an item that is not in review", async () => {
    const id = await addItem();

    const response = await requestChanges(id, { content: "Fix it" });

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "not_change_requestable" },
    });
  });

  test("answers 400 with the field error for an empty content", async () => {
    const id = await addInReviewItem();

    const response = await requestChanges(id, { content: " " });

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({
      status: 400,
      body: { errors: [{ field: "content", code: "required" }] },
    });
  });

  test("withdraws the queued request", async () => {
    const id = await addInReviewItem();
    await requestChanges(id, { content: "Fix it" });

    await withdraw(id);

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      changeRequest: null,
    });
  });

  test("keeps a withdrawn request as a row with its time", async () => {
    const id = await addInReviewItem();
    await requestChanges(id, { content: "Fix it" });

    await withdraw(id);

    expect(
      db.values(sql`SELECT withdrawn_at IS NOT NULL FROM change_requests`),
    ).toEqual([[1]]);
  });

  test("lets the item receive a request again after a withdrawal", async () => {
    const id = await addInReviewItem();
    await requestChanges(id, { content: "Fix it" });
    await withdraw(id);

    expect((await requestChanges(id, { content: "Fix it again" })).status).toBe(
      204,
    );
  });

  test("answers 409 with a reason when there is nothing to withdraw", async () => {
    const id = await addInReviewItem();

    const response = await withdraw(id);

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "not_withdrawable" },
    });
  });

  test("answers 404 for an unknown item", async () => {
    const response = await withdraw("0192ce07-8c4f-7d66-afec-2482b5c9b03c");

    expect(response.status).toBe(404);
  });

  function requestResolution(id: string) {
    return api.request(`/api/work-items/${id}/conflict-resolution`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: "{}",
    });
  }

  test("queues a conflict entry for a pull request that conflicts", async () => {
    const id = await addInReviewItem();
    pullRequestConflicts.set("run-1", true);

    await requestResolution(id);

    expect(
      db.values(sql`SELECT position, kind, body FROM change_request_entries`),
    ).toEqual([
      [0, "conflict", "PR と既定のブランチの衝突を解消してください。"],
    ]);
  });

  test("answers 204 for a pull request that conflicts", async () => {
    const id = await addInReviewItem();
    pullRequestConflicts.set("run-1", true);

    expect((await requestResolution(id)).status).toBe(204);
  });

  test("answers 409 when the pull request does not conflict", async () => {
    const id = await addInReviewItem();

    const response = await requestResolution(id);

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "not_conflicting" },
    });
  });

  test("answers 404 for an unknown item", async () => {
    const response = await requestResolution(
      "0192ce07-8c4f-7d66-afec-2482b5c9b03c",
    );

    expect(response.status).toBe(404);
  });
});

describe("assembled revision run API", () => {
  // PR を作った実行 run-1 と、その依頼で始めた修正の実行 run-2 を持つタスク。修正の実行は、確認待ちから始まる。
  async function addRevisedItem(): Promise<string> {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      startSha: "a".repeat(40),
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();
    await api.request(`/api/work-items/${id}/change-request`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Rename the helper." }),
    });
    const [queued] = createSqliteChangeRequestRepository(db).listQueued();
    createSqliteWorkItemRepository(db).startRevision({
      requestId: queued?.id ?? "",
      run: {
        extensionRepository: null,
        extensionSha: null,
        id: "run-2",
        workItemId: id,
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: new Date("2026-12-04T10:00:00.000Z"),
        originRunId: "run-1",
        continuesRunId: null,
        startSha: "a".repeat(40),
        prNumber: 7,
        prUrl: "https://github.com/acme/web/pull/7",
        defaultBranch: "main",
      },
      change: {
        at: new Date("2026-12-04T10:00:00.000Z"),
        actor: "human",
        reason: "change_requested",
        runId: "run-2",
      },
    });
    return id;
  }

  test("shows the run that created the pull request and the request on the revision run", async () => {
    const id = await addRevisedItem();

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          id: "run-2",
          originRunId: "run-1",
          changeRequest: {
            entries: [
              {
                id: expect.any(String),
                kind: "screen",
                body: "Rename the helper.",
              },
            ],
            requestedAt: expect.any(String),
          },
        },
        { id: "run-1", originRunId: null, changeRequest: null },
      ],
    });
  });

  test("no longer shows the request as queued once it started a run", async () => {
    const id = await addRevisedItem();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "running",
      changeRequest: null,
    });
  });

  // タスクを指す、本文が空の操作を送る。
  function act(id: string, action: string) {
    return api.request(`/api/work-items/${id}/${action}`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: "{}",
    });
  }

  test("pauses the revision run and the item", async () => {
    const id = await addRevisedItem();

    const response = await act(id, "pause");

    expect(response.status).toBe(204);
  });

  test("shows the item as paused after the revision run was paused", async () => {
    const id = await addRevisedItem();

    await act(id, "pause");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "paused",
    });
  });

  test("takes a request to resume the paused revision run", async () => {
    const id = await addRevisedItem();
    await act(id, "pause");

    const response = await act(id, "resume");

    expect(response.status).toBe(204);
  });

  test("returns the item to review when a person stops the paused revision run", async () => {
    const id = await addRevisedItem();
    await act(id, "pause");

    await act(id, "cancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "in_review",
    });
  });

  test("returns the item to review when a person stops the revision run", async () => {
    const id = await addRevisedItem();

    await api.request(`/api/work-items/${id}/cancel`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: "{}",
    });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "in_review",
    });
  });
});

describe("assembled API of the Issues left after the merge", () => {
  // PR のマージで完了し、元の Issue が開いていると読めたタスク。
  async function addLeftoverItem(): Promise<string> {
    const id = await addRunningItem();
    createSqliteRunRepository(db).update("run-1", {
      result: "succeeded",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "done", source: "github_issue" })
      .where(eq(workItems.id, id))
      .run();
    db.insert(workItemStatusChanges)
      .values({
        workItemId: id,
        fromStatus: "in_review",
        toStatus: "done",
        actor: "factory",
        reason: "pr_merged",
        runId: "run-1",
        changedAt: new Date("2026-12-04T10:00:00.000Z"),
      })
      .run();
    db.insert(githubIssues)
      .values({
        githubNodeId: "I_1",
        repositoryFullName: "acme/web",
        repositoryGithubId: "R_1",
        number: 3,
        url: "https://github.com/acme/web/issues/3",
        disposition: "added",
        workItemId: id,
        decidedAt: new Date("2026-12-04T08:00:00.000Z"),
      })
      .run();
    createSqliteIssueLeftoverStore(db).record(
      new Map([["I_1", "open"]]),
      new Date("2026-12-04T10:10:00.000Z"),
    );
    return id;
  }

  test("lists the item whose Issue is still open", async () => {
    const id = await addLeftoverItem();

    expect(await get("/api/work-items/leftover-issues")).toMatchObject({
      items: [
        {
          id,
          issue: { repository: "acme/web", number: 3 },
          issueLeftover: { state: "open", omissions: { kind: "unknown" } },
        },
      ],
    });
  });

  test("tells the detail of the item", async () => {
    const id = await addLeftoverItem();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      issueLeftover: {
        state: "open",
        pullRequestUrl: "https://github.com/acme/web/pull/7",
      },
    });
  });

  // 見張りの、閉じる段と確かめる段を、書いたことを控える偽の GitHub で流す。
  function watcher() {
    const clock = { now: () => systemClock.now() };
    const issue: { state: IssueState; closes: boolean } = {
      state: "open",
      closes: true,
    };
    const written: string[][] = [];
    const github: Pick<
      GithubIssues,
      "readIssueStates" | "closeIssue" | "commentOnIssue"
    > = {
      readIssueStates: async (ids) => ({
        ok: true,
        value: new Map(ids.map((id) => [id, issue.state])),
      }),
      closeIssue: async (id) => {
        written.push(["close", id]);
        if (!issue.closes) return { ok: false, outcome: "rejected" };
        issue.state = "closed";
        return { ok: true };
      },
      commentOnIssue: async ({ issueId, body }) => {
        written.push(["comment", issueId, body]);
        return {
          ok: true,
          comment: {
            nodeId: "IC_1",
            url: "https://github.com/acme/web/issues/3",
          },
        };
      },
    };
    const steps = [
      createCloseIssues({
        store: createSqliteIssueClosureStore(db),
        github,
        clock,
        pause: async () => {},
        log: () => {},
        onError: (error) => {
          throw error;
        },
      }),
      createCheckLeftoverIssues({
        store: createSqliteIssueLeftoverStore(db),
        github,
        clock,
        log: () => {},
      }),
    ];
    return {
      written,
      issue,
      // `daysLater` は、今から進めた日数。その時刻に1回分を流す。
      round: async (daysLater = 0) => {
        clock.now = () =>
          new Date(systemClock.now().getTime() + daysLater * 86_400_000);
        for (const step of steps) await step();
      },
    };
  }

  function decide(id: string, choice: "close" | "keep") {
    return api.request(`/api/work-items/${id}/leftover-issue`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ action: choice }),
    });
  }

  const NONE = { items: [] };

  test("closes the Issue with the fixed comment after a person chose it, and tells nothing more", async () => {
    const id = await addLeftoverItem();
    const { round, written } = watcher();

    const response = await decide(id, "close");
    await round();

    expect([
      response.status,
      written,
      await get("/api/work-items/leftover-issues"),
    ]).toEqual([
      204,
      [
        ["close", "I_1"],
        ["comment", "I_1", issueClosingNoticeText(1, "left_open_after_merge")],
      ],
      NONE,
    ]);
  });

  test("tells that the Issue is being closed until the round, and takes no other choice", async () => {
    const id = await addLeftoverItem();
    await decide(id, "close");

    const again = await decide(id, "keep");

    expect([
      again.status,
      await again.json(),
      await get(`/api/work-items/${id}`),
    ]).toMatchObject([
      409,
      { reason: "issue_not_decidable" },
      { issueLeftover: { state: "closing", closable: false } },
    ]);
  });

  test("does not write to GitHub however long nobody chooses", async () => {
    const id = await addLeftoverItem();
    const { round, written } = watcher();

    for (const days of [0, 1, 30, 365]) await round(days);

    expect([written, await get(`/api/work-items/${id}`)]).toMatchObject([
      [],
      { issueLeftover: { state: "open" } },
    ]);
  });

  test("lets a person choose again after the factory could not close the Issue in a day", async () => {
    const id = await addLeftoverItem();
    const { round, issue } = watcher();
    issue.closes = false;
    await decide(id, "close");
    await round();
    await round(2);
    const failed = await get(`/api/work-items/${id}`);
    issue.closes = true;

    await decide(id, "close");
    await round();

    expect([failed, issue.state]).toMatchObject([
      { issueLeftover: { state: "close_failed", closable: true } },
      "closed",
    ]);
  });

  test("tells nothing more after a person chose to keep the Issue open", async () => {
    const id = await addLeftoverItem();
    const { round, written } = watcher();

    const response = await decide(id, "keep");
    await round(30);

    expect([
      response.status,
      written,
      await get("/api/work-items/leftover-issues"),
    ]).toEqual([204, [], NONE]);
  });

  test("never closes an Issue in another repository", async () => {
    const id = await addLeftoverItem();
    db.update(githubIssues)
      .set({ repositoryFullName: "acme/issues", repositoryGithubId: "R_2" })
      .run();
    const { round, written } = watcher();

    const response = await decide(id, "close");
    await round();

    expect([response.status, await response.json(), written]).toEqual([
      409,
      { error: "Conflict", reason: "issue_in_other_repository" },
      [],
    ]);
  });

  test("does not count the item as something that needs a person", async () => {
    await addLeftoverItem();

    expect(await get("/api/factory")).toMatchObject({ attention: [] });
  });
});

describe("assembled pull request conflict API", () => {
  // タスクを足し、PR を作った実行を持つ確認待ちにする。
  async function addInReviewItem(): Promise<string> {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  test("tells the detail that the pull request conflicts", async () => {
    const id = await addInReviewItem();
    pullRequestConflicts.set("run-1", true);

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      pullRequestConflicting: true,
    });
  });

  test("tells the row of the list that the pull request conflicts", async () => {
    const id = await addInReviewItem();
    pullRequestConflicts.set("run-1", true);

    expect(await get("/api/work-items")).toMatchObject({
      items: [{ id, pullRequestConflicting: true }],
    });
  });

  test("tells the factory of the item that needs a person", async () => {
    const id = await addInReviewItem();
    pullRequestConflicts.set("run-1", true);

    expect(await get("/api/factory")).toMatchObject({
      attention: [
        {
          key: "pull_request_conflicting:run-1",
          kind: "pull_request_conflicting",
          workItemId: id,
        },
      ],
    });
  });

  describe("after the pull request was closed and made again", () => {
    // 閉じた PR の実行(run-1)に印が付いたまま、同じタスクの新しい実行(run-2)が PR を作って確認待ちにいる。
    async function addRetriedItem(): Promise<string> {
      const id = await addInReviewItem();
      const runs = createSqliteRunRepository(db);
      runs.add({
        extensionRepository: null,
        extensionSha: null,
        id: "run-2",
        workItemId: id,
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-2",
        startedAt: new Date("2026-12-04T10:00:00.000Z"),
      });
      runs.update("run-2", {
        result: "succeeded",
        prNumber: 9,
        prUrl: "https://github.com/acme/web/pull/9",
      });
      pullRequestConflicts.set("run-1", true);
      return id;
    }

    test("does not tell the detail of the old mark", async () => {
      const id = await addRetriedItem();

      expect(await get(`/api/work-items/${id}`)).toMatchObject({
        pullRequestConflicting: false,
      });
    });

    test("does not tell the row of the list of the old mark", async () => {
      const id = await addRetriedItem();

      expect(await get("/api/work-items")).toMatchObject({
        items: [{ id, pullRequestConflicting: false }],
      });
    });

    test("does not tell the factory of the old mark", async () => {
      await addRetriedItem();

      expect(await get("/api/factory")).toMatchObject({ attention: [] });
    });
  });

  test("tells nothing while the pull request does not conflict", async () => {
    const id = await addInReviewItem();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      pullRequestConflicting: false,
    });
  });
});

describe("assembled continue API", () => {
  // 入力待ちのタスクと、その開いた止まりを作る。
  async function addParkedItem(): Promise<{ id: string; requestId: string }> {
    const id = await addRunningItem();
    const requestId = crypto.randomUUID();
    const at = new Date("2026-12-10T09:00:00.000Z");
    createSqliteWorkItemRepository(db).parkForInput({
      request: {
        id: requestId,
        workItemId: id,
        runId: "run-1",
        failureKind: "checks_failed",
        facts: {
          failedCheck: "test",
          fixCount: 2,
          fixLimit: 2,
          activeMs: 1000,
          costUsd: 0.5,
          budgetUsd: 10,
          budgetLow: false,
          fixNotStarted: false,
          headSha: null,
          changes: null,
          uncommitted: null,
          reviewFlags: null,
        },
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: at,
      },
      change: {
        at,
        actor: "factory",
        reason: "checks_failed",
        runId: "run-1",
        run: { result: "failed", failureKind: "checks_failed", finishedAt: at },
      },
    });
    return { id, requestId };
  }

  function sendContinue(id: string, body: unknown) {
    return api.request(`/api/work-items/${id}/continue`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  test("tells the id of the open stop in the item, as one that waits for an answer", async () => {
    const { id, requestId } = await addParkedItem();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "awaiting_input",
      inputRequest: { id: requestId, state: "unanswered" },
    });
  });

  test("tells the content of the open stop in the item", async () => {
    const { id, requestId } = await addParkedItem();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      inputRequest: {
        id: requestId,
        state: "unanswered",
        failureKind: "checks_failed",
        factsUnreadable: false,
        facts: { failedCheck: "test", fixCount: 2, fixLimit: 2 },
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: "2026-12-10T09:00:00.000Z",
        note: null,
        answeredAt: null,
      },
    });
  });

  test("tells the state of the stop in the row of the list", async () => {
    const { id } = await addParkedItem();

    expect(await get("/api/work-items")).toMatchObject({
      items: [{ id, status: "awaiting_input", inputState: "unanswered" }],
    });
  });

  test("tells the run that stopped, with the state of its stop", async () => {
    const { id, requestId } = await addParkedItem();

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          id: "run-1",
          inputRequest: { id: requestId, state: "unanswered" },
          continuesInputRequest: null,
        },
      ],
    });
  });

  test("takes the note and keeps the item waiting until the run starts", async () => {
    const { id, requestId } = await addParkedItem();

    const response = await sendContinue(id, {
      inputRequestId: requestId,
      note: "Use the second option.",
    });

    expect([response.status, await get(`/api/work-items/${id}`)]).toEqual([
      204,
      expect.objectContaining({
        status: "awaiting_input",
        inputRequest: expect.objectContaining({
          id: requestId,
          state: "queued",
          note: "Use the second option.",
        }),
      }),
    ]);
  });

  test("stores the note on the stop without the spaces around it", async () => {
    const { id, requestId } = await addParkedItem();

    await sendContinue(id, {
      inputRequestId: requestId,
      note: "  Use the second option.  ",
    });

    expect(createSqliteInputRequestRepository(db).findOpen(id)?.note).toBe(
      "Use the second option.",
    );
  });

  test("gives back the note as an unanswered stop after the cancel is undone", async () => {
    const { id, requestId } = await addParkedItem();
    await sendContinue(id, { inputRequestId: requestId, note: "Use it." });
    await action(id, "cancel");
    await action(id, "uncancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "awaiting_input",
      inputRequest: {
        id: requestId,
        state: "unanswered",
        note: "Use it.",
        answeredAt: null,
      },
    });
  });

  // やり直しの途中で落ちると、入力待ちのタスクに、開いた止まりが残らない。画面は、帯の理由と、やり直す、中止の操作を、それでも出せる。
  describe("an item that waits for input with no open stop", () => {
    async function addStopless() {
      const { id, requestId } = await addParkedItem();
      createSqliteInputRequestRepository(db).close(requestId, new Date());
      return id;
    }

    test("gives no stop in the detail", async () => {
      const id = await addStopless();

      expect(await get(`/api/work-items/${id}`)).toMatchObject({
        status: "awaiting_input",
        inputRequest: null,
      });
    });

    test("still gives the failure of the stopped run in the row", async () => {
      await addStopless();

      expect(await get("/api/work-items")).toMatchObject({
        items: [
          {
            status: "awaiting_input",
            run: { failureKind: "checks_failed" },
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            factoryWait: null,
          },
        ],
      });
    });

    test("can still be retried from the screen", async () => {
      const id = await addStopless();

      const response = await api.request(`/api/work-items/${id}/retry`, {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: "{}",
      });

      expect(response.status).toBe(204);
    });
  });

  test("answers 409 not_continuable for the second answer", async () => {
    const { id, requestId } = await addParkedItem();
    await sendContinue(id, { inputRequestId: requestId, note: "" });

    const response = await sendContinue(id, {
      inputRequestId: requestId,
      note: "again",
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "not_continuable" },
    ]);
  });

  test("answers 409 input_request_changed for a stop that the person did not see", async () => {
    const { id } = await addParkedItem();

    const response = await sendContinue(id, {
      inputRequestId: crypto.randomUUID(),
      note: "",
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "input_request_changed" },
    ]);
  });

  test("answers 409 not_continuable for an item that does not wait for input", async () => {
    const id = await addRunningItem();

    const response = await sendContinue(id, {
      inputRequestId: crypto.randomUUID(),
      note: "",
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "not_continuable" },
    ]);
  });

  test("answers 400 with the field of a note over the limit", async () => {
    const { id, requestId } = await addParkedItem();

    const response = await sendContinue(id, {
      inputRequestId: requestId,
      note: "a".repeat(10_001),
    });

    expect([response.status, await response.json()]).toEqual([
      400,
      { errors: [{ field: "note", code: "too_long", max: 10_000 }] },
    ]);
  });

  test("answers 404 for an item that is gone", async () => {
    const response = await sendContinue(crypto.randomUUID(), {
      inputRequestId: crypto.randomUUID(),
      note: "",
    });

    expect(response.status).toBe(404);
  });
});

describe("assembled complete-no-change API", () => {
  beforeEach(() => {
    workTree.head = COMPLETE_START;
    workTree.clean = true;
    workTree.currentBranch = "feature/afk-1";
  });

  // 入力待ちのタスク。止まった実行は、着手のコミットから動かず、コミットしていない変更もなかった。
  async function addUntouchedItem(): Promise<{
    id: string;
    requestId: string;
  }> {
    const id = await addRunningItem();
    createSqliteRunRepository(db).update("run-1", { startSha: COMPLETE_START });
    const requestId = crypto.randomUUID();
    const at = new Date("2026-12-10T09:00:00.000Z");
    createSqliteWorkItemRepository(db).parkForInput({
      request: {
        id: requestId,
        workItemId: id,
        runId: "run-1",
        failureKind: "no_commits",
        facts: {
          failedCheck: null,
          fixCount: 0,
          fixLimit: 2,
          activeMs: 1000,
          costUsd: 0.5,
          budgetUsd: 10,
          budgetLow: false,
          fixNotStarted: false,
          headSha: COMPLETE_START,
          changes: {
            files: 0,
            additions: 0,
            deletions: 0,
            paths: [],
            omitted: 0,
          },
          uncommitted: { paths: [], omitted: 0 },
          reviewFlags: [],
        },
        agentMessage: "Already fixed.",
        agentMessageTruncated: false,
        askedAt: at,
      },
      change: {
        at,
        actor: "factory",
        reason: "no_commits",
        runId: "run-1",
        run: { result: "failed", failureKind: "no_commits", finishedAt: at },
      },
    });
    return { id, requestId };
  }

  function sendComplete(id: string, body: Record<string, unknown>) {
    return api.request(`/api/work-items/${id}/complete-no-change`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ closeIssue: false, ...body }),
    });
  }

  // 元が GitHub の Issue である印を、タスクに付ける。Issue から足したタスクと同じ行である。
  function linkToIssue(id: string) {
    db.update(workItems)
      .set({ source: "github_issue" })
      .where(eq(workItems.id, id))
      .run();
    db.insert(githubIssues)
      .values({
        githubNodeId: "I_1",
        repositoryFullName: "acme/web",
        repositoryGithubId: "R_1",
        number: 7,
        url: "https://github.com/acme/web/issues/7",
        disposition: "added",
        workItemId: id,
        decidedAt: new Date("2026-12-09T10:00:00.000Z"),
      })
      .run();
  }

  test("plans to close the Issue when the person chose so, and tells it as pending", async () => {
    const { id, requestId } = await addUntouchedItem();
    linkToIssue(id);

    await sendComplete(id, { inputRequestId: requestId, closeIssue: true });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      doneReason: "no_change_needed",
      issueClose: "pending",
    });
  });

  test("tells that the Issue stays open when the person chose so", async () => {
    const { id, requestId } = await addUntouchedItem();
    linkToIssue(id);

    await sendComplete(id, { inputRequestId: requestId, closeIssue: false });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      issueClose: "keep_open",
    });
  });

  test("completes an item that did not come from an Issue without a plan, even when asked to close", async () => {
    const { id, requestId } = await addUntouchedItem();

    await sendComplete(id, { inputRequestId: requestId, closeIssue: true });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "done",
      issueClose: null,
      issueLeftover: null,
    });
  });

  test("answers 400 for a body without the choice to close the Issue", async () => {
    const { id, requestId } = await addUntouchedItem();

    const response = await api.request(
      `/api/work-items/${id}/complete-no-change`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ inputRequestId: requestId }),
      },
    );

    expect(response.status).toBe(400);
  });

  test("tells that the stop can be completed without a change", async () => {
    const { id } = await addUntouchedItem();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      inputRequest: { completable: true },
    });
  });

  test("completes the item and keeps the run as a failure", async () => {
    const { id, requestId } = await addUntouchedItem();

    const response = await sendComplete(id, { inputRequestId: requestId });

    expect([
      response.status,
      await get(`/api/work-items/${id}`),
      await get(`/api/work-items/${id}/runs`),
    ]).toEqual([
      204,
      expect.objectContaining({
        status: "done",
        inputRequest: null,
        doneReason: "no_change_needed",
      }),
      expect.objectContaining({
        items: [expect.objectContaining({ id: "run-1", result: "failed" })],
      }),
    ]);
  });

  test("closes the stop and schedules the cleanup of the worktree at once", async () => {
    const { id, requestId } = await addUntouchedItem();

    await sendComplete(id, { inputRequestId: requestId });

    expect([
      createSqliteInputRequestRepository(db).findOpen(id),
      createSqliteRunCleanupRepository(db).take("run-1"),
    ]).toEqual([
      undefined,
      expect.objectContaining({ runId: "run-1", removeRunFolder: false }),
    ]);
  });

  test("answers 409 work_changed for a work tree that has a change", async () => {
    const { id, requestId } = await addUntouchedItem();
    workTree.clean = false;

    const response = await sendComplete(id, { inputRequestId: requestId });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "work_changed" },
    ]);
  });

  test("answers 409 work_changed for a HEAD that left the branch", async () => {
    const { id, requestId } = await addUntouchedItem();
    workTree.currentBranch = null;

    const response = await sendComplete(id, { inputRequestId: requestId });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "work_changed" },
    ]);
  });

  test("answers 409 not_completable for a second request", async () => {
    const { id, requestId } = await addUntouchedItem();
    await sendComplete(id, { inputRequestId: requestId });

    const response = await sendComplete(id, { inputRequestId: requestId });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "not_completable" },
    ]);
  });

  test("answers 409 input_request_changed for a stop that the person did not see", async () => {
    const { id } = await addUntouchedItem();

    const response = await sendComplete(id, {
      inputRequestId: crypto.randomUUID(),
    });

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "input_request_changed" },
    ]);
  });

  test("answers 404 for an item that is gone", async () => {
    const response = await sendComplete(crypto.randomUUID(), {
      inputRequestId: crypto.randomUUID(),
    });

    expect(response.status).toBe(404);
  });
});

describe("assembled readiness API", () => {
  function check(body: unknown) {
    return api.request("/api/work-items/readiness", {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  const BODY = { title: "Add a search box", kind: "feature" };

  test("answers that nothing is missing for an item with a product", async () => {
    const productId = await addProduct("ブログ");
    await addRepository(productId, "acme/blog-web");

    const response = await check({ ...BODY, productId });

    expect([response.status, await response.json()]).toEqual([
      200,
      { items: [], agent: "judged", ready: true },
    ]);
  });

  test("lists an undecided product before what the agent found", async () => {
    readinessAgent.outcome = Promise.resolve({
      kind: "completed",
      sessionId: "s1",
      totalCostUsd: 0.05,
      resultText: "Done.",
      structuredOutput: { missing: [{ text: "完了の条件を書いてください" }] },
      durationMs: 1,
      rateLimit: null,
    });

    const response = await check(BODY);

    expect(await response.json()).toEqual({
      items: [
        { kind: "product", blocker: "no_product" },
        { kind: "description", text: "完了の条件を書いてください" },
      ],
      agent: "judged",
      ready: false,
    });
  });

  test("answers with the field errors of adding when the input is invalid", async () => {
    const response = await check({ ...BODY, title: "  " });

    expect([response.status, await response.json()]).toEqual([
      400,
      { errors: [{ field: "title", code: "required" }] },
    ]);
  });

  test("does not start the agent for an invalid input", async () => {
    await check({ ...BODY, kind: "nope" });

    expect(readinessAgent.requests).toEqual([]);
  });

  test("creates no work item", async () => {
    await check(BODY);

    expect(await listIds()).toEqual([]);
  });

  test("answers 409 while another check runs", async () => {
    const gate = Promise.withResolvers<AgentOutcome>();
    readinessAgent.outcome = gate.promise;
    const first = check(BODY);
    await Bun.sleep(0);

    const second = await check(BODY);

    gate.resolve({
      kind: "timed_out",
      sessionId: null,
      totalCostUsd: null,
      detail: "slow",
      durationMs: 1,
      rateLimit: null,
    });
    await first;
    expect([second.status, await second.json()]).toEqual([
      409,
      { error: "Conflict", reason: "readiness_in_progress" },
    ]);
  });

  test("stops the agent when the request is aborted", async () => {
    const controller = new AbortController();
    const response = api.request("/api/work-items/readiness", {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(BODY),
      signal: controller.signal,
    });
    await Bun.sleep(0);

    controller.abort();
    await Promise.resolve(response).catch(() => undefined);

    expect(readinessAgent.requests[0]?.signal.aborted).toBe(true);
  });
});

describe("assembled issue changes API", () => {
  const store = () => createSqliteIssueIntakeStore(db, () => {});
  const EDITED = new Date("2026-12-10T09:00:00.000Z");
  const COMMENTED = new Date("2026-12-10T10:00:00.000Z");

  // Issue から足したタスクと同じ行を、タスクに結ぶ。
  async function addIssueItem(): Promise<string> {
    const id = await addItem();
    db.update(workItems)
      .set({ source: "github_issue" })
      .where(eq(workItems.id, id))
      .run();
    db.insert(githubIssues)
      .values({
        githubNodeId: "I_1",
        repositoryFullName: "acme/web",
        repositoryGithubId: "R_1",
        number: 7,
        url: "https://github.com/acme/web/issues/7",
        disposition: "added",
        workItemId: id,
        decidedAt: new Date("2026-12-09T10:00:00.000Z"),
      })
      .run();
    return id;
  }

  function acknowledge(id: string, latestAt: Date) {
    return api.request(`/api/work-items/${id}/issue-changes/ack`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ latestAt: latestAt.toISOString() }),
    });
  }

  test("tells the changes that the round recorded", async () => {
    const id = await addIssueItem();
    store().recordChanges(id, {
      bodyEditedAt: EDITED,
      newComments: 2,
      latestCommentAt: COMMENTED,
    });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      issue: {
        changes: {
          bodyEditedAt: EDITED.toISOString(),
          newComments: 2,
          latestAt: COMMENTED.toISOString(),
        },
      },
    });
  });

  test("returns 204 and tells no change after it is acknowledged", async () => {
    const id = await addIssueItem();
    store().recordChanges(id, {
      bodyEditedAt: EDITED,
      newComments: 0,
      latestCommentAt: null,
    });

    const response = await acknowledge(id, EDITED);

    expect([response.status, await get(`/api/work-items/${id}`)]).toMatchObject(
      [204, { issue: { changes: null } }],
    );
  });

  test("keeps what the person did not see, and asks for a round to count it again", async () => {
    const id = await addIssueItem();
    store().recordChanges(id, {
      bodyEditedAt: EDITED,
      newComments: 2,
      latestCommentAt: COMMENTED,
    });

    await acknowledge(id, EDITED);

    expect([rounds, await get(`/api/work-items/${id}`)]).toMatchObject([
      1,
      { issue: { changes: { newComments: 2 } } },
    ]);
  });

  test("returns 404 for an item that is not there", async () => {
    const response = await acknowledge(crypto.randomUUID(), EDITED);

    expect(response.status).toBe(404);
  });
});

describe("assembled metrics series API", () => {
  // タスクを足し、実行が作った PR を、その時刻にマージしたことにする。
  async function addMergedPullRequest(runId: string, mergedAt: Date) {
    const id = await addItem();
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: runId,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: `feature/afk-${runId}`,
      startedAt: mergedAt,
    });
    createSqliteRunRepository(db).update(runId, {
      result: "succeeded",
      prNumber: 7,
    });
    db.insert(workItemStatusChanges)
      .values({
        workItemId: id,
        runId,
        fromStatus: "in_review",
        toStatus: "done",
        changedAt: mergedAt,
        reason: "pr_merged",
        actor: "factory",
      })
      .run();
  }

  // JST の 12/01 と 12/04 と 12/08 にマージした PR。12/04 は UTC では 12/03 の夜である。
  async function addPullRequests() {
    await addMergedPullRequest("run-1", new Date("2026-12-01T03:00:00.000Z"));
    await addMergedPullRequest("run-2", new Date("2026-12-03T20:00:00.000Z"));
    await addMergedPullRequest("run-3", new Date("2026-12-08T10:00:00.000Z"));
  }

  const PullRequestCounts = z.object({
    buckets: z.array(
      z.object({ metrics: z.object({ pullRequestCount: z.number() }) }),
    ),
  });

  test("splits the pull requests of a range among the buckets", async () => {
    await addPullRequests();

    const body = PullRequestCounts.parse(
      await get(
        "/api/metrics/series?since=2026-12-01&until=2026-12-10&by=week",
      ),
    );

    expect(
      body.buckets.map((bucket) => bucket.metrics.pullRequestCount),
    ).toEqual([2, 1]);
  });

  test("sums to the count of the whole range", async () => {
    await addPullRequests();

    const body = PullRequestCounts.parse(
      await get("/api/metrics/series?since=2026-12-01&until=2026-12-10&by=day"),
    );
    const whole = z
      .object({ pullRequestCount: z.number() })
      .parse(await get("/api/metrics?since=2026-12-01&until=2026-12-10"));

    expect(
      body.buckets.reduce(
        (sum, bucket) => sum + bucket.metrics.pullRequestCount,
        0,
      ),
    ).toBe(whole.pullRequestCount);
  });

  test("puts a pull request at the edge of a day in the bucket of that day", async () => {
    // 12/04 の最後の1ミリ秒と、12/05 の0時ちょうど(JST)。
    await addMergedPullRequest("run-1", new Date("2026-12-04T14:59:59.999Z"));
    await addMergedPullRequest("run-2", new Date("2026-12-04T15:00:00.000Z"));

    const body = PullRequestCounts.parse(
      await get("/api/metrics/series?since=2026-12-04&until=2026-12-05&by=day"),
    );

    expect(
      body.buckets.map((bucket) => bucket.metrics.pullRequestCount),
    ).toEqual([1, 1]);
  });

  test("gives each bucket the numbers of the same dates in GET /api/metrics, without the numbers that only the whole period has", async () => {
    await addPullRequests();

    const body = await get(
      "/api/metrics/series?since=2026-12-02&until=2026-12-08&by=week",
    );
    const {
      byChange: _byChange,
      prePrReviews: _prePrReviews,
      modelCalls: _modelCalls,
      sendBacks: _sendBacks,
      byAspect: _byAspect,
      stopReasons: _stopReasons,
      internalErrorGroups: _internalErrorGroups,
      ...numbers
    } = z
      .looseObject({
        byChange: z.unknown(),
        prePrReviews: z.unknown(),
        modelCalls: z.unknown(),
        sendBacks: z.unknown(),
        byAspect: z.unknown(),
        stopReasons: z.unknown(),
        internalErrorGroups: z.unknown(),
      })
      .parse(await get("/api/metrics?since=2026-12-02&until=2026-12-08"));

    expect(body).toEqual({
      by: "week",
      buckets: [{ since: "2026-12-02", until: "2026-12-08", metrics: numbers }],
    });
  });

  test("gives GET /api/metrics the breakdown by the change", async () => {
    await addPullRequests();

    const body = z
      .object({
        byChange: z.object({
          pullRequests: z.object({
            bySize: z.object({
              unrecorded: z.object({ pullRequestCount: z.number() }),
            }),
          }),
        }),
      })
      .parse(await get("/api/metrics?since=2026-12-02&until=2026-12-08"));

    expect(body.byChange.pullRequests.bySize.unrecorded.pullRequestCount).toBe(
      2,
    );
  });

  test("gives GET /api/metrics the model calls with the launches of the period", async () => {
    const body = z
      .object({
        modelCalls: z.object({
          launches: z.number(),
          launchesWithRecords: z.number(),
          models: z.array(z.unknown()),
          others: z.null(),
          byEffort: z.unknown(),
        }),
      })
      .parse(await get("/api/metrics?since=2026-12-02&until=2026-12-08"));

    expect(body.modelCalls).toEqual({
      launches: 0,
      launchesWithRecords: 0,
      models: [],
      others: null,
      byEffort: { rows: [], others: null },
    });
  });

  test("gives GET /api/metrics the pre-PR reviews, and each pull request in one group", async () => {
    await addPullRequests();

    const body = z
      .object({
        prePrReviews: z.object({
          byResult: z.object({
            not_reviewed: z.object({ pullRequestCount: z.number() }),
          }),
        }),
      })
      .parse(await get("/api/metrics?since=2026-12-02&until=2026-12-08"));

    expect(body.prePrReviews.byResult.not_reviewed.pullRequestCount).toBe(2);
  });
});

// 監査が、新しい案「Run the tests in the check」を1つ挙げた状態を作る。案の番号は 1 になる。
function raiseProposal() {
  const at = new Date("2026-12-04T00:00:00.000Z");
  const items = createSqliteWorkItemRepository(db);
  items.add({
    id: "audit-1",
    title: "Audit",
    kind: "investigation",
    description: "",
    productId: null,
    repository: null,
    source: "audit",
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt: at,
    updatedAt: at,
  });
  db.insert(audits)
    .values({
      workItemId: "audit-1",
      runId: "gone",
      mergeCommitSha: "a".repeat(40),
      createdAt: at,
    })
    .run();
  items.setStatus("audit-1", "todo", "running", {
    at,
    actor: "factory",
    reason: "start",
    runId: null,
  });
  items.setStatus("audit-1", "running", "reported", {
    at,
    actor: "factory",
    reason: "reported",
    runId: null,
    auditSightings: [
      {
        index: 0,
        severity: "critical",
        stage: "検証",
        target: "両方",
        proposal: { kind: "new", title: "Run the tests in the check" },
        aspect: null,
      },
    ],
  });
}

function setTreatment(number: string, body: unknown) {
  return api.request(`/api/audit-proposals/${number}`, {
    method: "PATCH",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("assembled audit proposals API", () => {
  test("returns no audit and no proposal for an empty database", async () => {
    expect(await get("/api/audit-proposals")).toEqual({
      audits: { total: 0, clean: 0, found: 0, unreadable: 0 },
      proposals: [],
    });
  });

  test("returns a proposal that an audit raised, with the audit and its pull request", async () => {
    raiseProposal();

    expect(await get("/api/audit-proposals?since=2026-12-01")).toEqual({
      audits: { total: 1, clean: 0, found: 1, unreadable: 0 },
      proposals: [
        {
          number: 1,
          title: "Run the tests in the check",
          stage: "検証",
          treatment: "open",
          count: 1,
          severity: "critical",
          firstAt: "2026-12-04T00:00:00.000Z",
          lastAt: "2026-12-04T00:00:00.000Z",
          evidence: [
            {
              workItemId: "audit-1",
              workItemNumber: 1,
              pullRequest: null,
              severity: "critical",
              fixTarget: "両方",
              at: "2026-12-04T00:00:00.000Z",
            },
          ],
          workItem: null,
          recurrences: 0,
        },
      ],
    });
  });

  test("returns the draft of a work item, with the finding read from the report of the audit", async () => {
    raiseProposal();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "audit-run-1",
      workItemId: "audit-1",
      attempt: 1,
      repository: "acme/web",
      branch: "audit/1",
      startedAt: new Date("2026-12-04T00:00:00.000Z"),
    });
    runs.update("audit-run-1", {
      report: {
        overview: null,
        conclusion: "Found.",
        confidence: null,
        confidenceReason: null,
        findings: [
          {
            title: "【重大】The check skips the tests",
            body: "The check never runs them.",
            references: [],
          },
        ],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: false,
        truncated: false,
      },
    });

    expect(await get("/api/audit-proposals/1/draft")).toMatchObject({
      title: "Run the tests in the check",
      description: expect.stringContaining(
        "> 【重大】The check skips the tests\n>\n> The check never runs them.",
      ),
    });
  });

  test("answers 404 for the draft of a proposal that does not exist", async () => {
    expect(
      (await api.request("/api/audit-proposals/7/draft", { headers: HEADERS }))
        .status,
    ).toBe(404);
  });

  test("links an item that is added from a proposal, and shows it in the list", async () => {
    raiseProposal();

    const added = await post({
      title: "Run the tests in the check",
      kind: "chore",
      auditProposal: 1,
    });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    expect(
      z
        .object({
          proposals: z.array(z.object({ workItem: z.unknown() })),
        })
        .parse(await get("/api/audit-proposals")).proposals[0]?.workItem,
    ).toEqual({ id, number: 2, status: "todo" });
  });

  // 案を挙げた時刻(2026-12-04)の前後に、タスクを完了にして、再発を読む。
  async function recurrencesAfterDoneAt(finishedAt: string): Promise<unknown> {
    raiseProposal();
    await post({ title: "Fix it", kind: "chore", auditProposal: 1 });
    db.run(
      sql`UPDATE work_items SET status = 'done', finished_at = ${Date.parse(finishedAt)} WHERE number = 2`,
    );
    return z
      .object({ proposals: z.array(z.object({ recurrences: z.unknown() })) })
      .parse(await get("/api/audit-proposals")).proposals[0]?.recurrences;
  }

  test("counts the audits that raised a proposal after its item was done", async () => {
    expect(await recurrencesAfterDoneAt("2026-12-01T00:00:00.000Z")).toBe(1);
  });

  test("counts none when the item was done after the last time the proposal was raised", async () => {
    expect(await recurrencesAfterDoneAt("2026-12-10T00:00:00.000Z")).toBe(0);
  });

  test("accepts a proposal that an item was added from", async () => {
    raiseProposal();

    await post({ title: "Fix it", kind: "chore", auditProposal: 1 });

    expect(
      z
        .object({ proposals: z.array(z.object({ treatment: z.string() })) })
        .parse(await get("/api/audit-proposals")).proposals,
    ).toEqual([{ treatment: "accepted" }]);
  });

  test("rejects an item that names a proposal that does not exist, and adds nothing", async () => {
    raiseProposal();

    const rejected = await post({
      title: "Fix it",
      kind: "chore",
      auditProposal: 9,
    });

    expect([rejected.status, await rejected.json()]).toEqual([
      400,
      { errors: [{ field: "auditProposal", code: "invalid_value" }] },
    ]);
  });

  test("keeps the work items as they were when an item names a proposal that does not exist", async () => {
    raiseProposal();
    await post({ title: "Fix it", kind: "chore", auditProposal: 9 });

    expect(db.values(sql`SELECT count(*) FROM work_items`)).toEqual([[1]]);
  });

  test("changes the treatment of a proposal and reads it back", async () => {
    raiseProposal();

    await setTreatment("1", { treatment: "accepted" });

    expect(
      z
        .object({
          proposals: z.array(
            z.object({
              treatment: z.string(),
            }),
          ),
        })
        .parse(await get("/api/audit-proposals")).proposals,
    ).toEqual([{ treatment: "accepted" }]);
  });

  describe("when the destination of the audit items is set", () => {
    // 生きているプロダクトと、その作業するリポジトリを、行き先にする。
    async function setDestination(): Promise<string> {
      const productId = await addProduct("ブログ");
      await addRepository(productId, "acme/blog-web");
      await send("PATCH", "/api/factory/settings", {
        auditItemDestination: { productId, repository: "acme/blog-web" },
      });
      return productId;
    }

    test("answers 200 with the made work item when it accepts a proposal", async () => {
      raiseProposal();
      await setDestination();

      const response = await setTreatment("1", { treatment: "accepted" });

      expect([response.status, await response.json()]).toEqual([
        200,
        { workItem: { id: expect.any(String), number: 2 } },
      ]);
    });

    test("makes a chore in the destination, linked to the proposal", async () => {
      raiseProposal();
      const productId = await setDestination();

      await setTreatment("1", { treatment: "accepted" });

      expect(
        db.values(
          sql`SELECT w.kind, w.status, w.source, w.product_id, w.repository, w.title FROM work_items w JOIN audit_proposal_work_items l ON l.work_item_id = w.id WHERE l.proposal_number = 1`,
        ),
      ).toEqual([
        [
          "chore",
          "todo",
          "ui",
          productId,
          "acme/blog-web",
          "Run the tests in the check",
        ],
      ]);
    });

    test("sets the treatment of the proposal in the same request", async () => {
      raiseProposal();
      await setDestination();

      await setTreatment("1", { treatment: "accepted" });

      expect(
        db.values(sql`SELECT treatment FROM audit_proposals WHERE number = 1`),
      ).toEqual([["accepted"]]);
    });

    test("shows the made item as the link of the proposal", async () => {
      raiseProposal();
      await setDestination();
      const response = await setTreatment("1", { treatment: "accepted" });
      const { workItem } = z
        .object({ workItem: z.object({ id: z.string(), number: z.number() }) })
        .parse(await response.json());

      expect(
        z
          .object({ proposals: z.array(z.object({ workItem: z.unknown() })) })
          .parse(await get("/api/audit-proposals")).proposals[0]?.workItem,
      ).toEqual({ ...workItem, status: "todo" });
    });

    test("takes the source cli from the body", async () => {
      raiseProposal();
      await setDestination();

      await setTreatment("1", { treatment: "accepted", source: "cli" });

      expect(
        db.values(sql`SELECT source FROM work_items WHERE number = 2`),
      ).toEqual([["cli"]]);
    });

    test("makes no second item when the proposal is accepted again after it was reopened", async () => {
      raiseProposal();
      await setDestination();
      await setTreatment("1", { treatment: "accepted" });
      await setTreatment("1", { treatment: "open" });

      const again = await setTreatment("1", { treatment: "accepted" });

      expect([
        again.status,
        db.values(sql`SELECT count(*) FROM work_items`),
      ]).toEqual([204, [[2]]]);
    });

    test("makes a new item when the linked item was canceled and the proposal is accepted again", async () => {
      raiseProposal();
      await setDestination();
      await setTreatment("1", { treatment: "accepted" });
      db.run(sql`UPDATE work_items SET status = 'canceled' WHERE number = 2`);
      await setTreatment("1", { treatment: "open" });

      const again = await setTreatment("1", { treatment: "accepted" });

      expect(again.status).toBe(200);
    });

    test("keeps the item when the treatment is changed away from accepted", async () => {
      raiseProposal();
      await setDestination();
      await setTreatment("1", { treatment: "accepted" });

      await setTreatment("1", { treatment: "dismissed" });

      expect(
        db.values(
          sql`SELECT status, deleted_at FROM work_items WHERE number = 2`,
        ),
      ).toEqual([["todo", null]]);
    });

    test("makes no item when the treatment is dismissed", async () => {
      raiseProposal();
      await setDestination();

      const response = await setTreatment("1", { treatment: "dismissed" });

      expect([
        response.status,
        db.values(sql`SELECT count(*) FROM work_items`),
      ]).toEqual([204, [[1]]]);
    });

    test("makes no item and still sets the treatment when the product was deleted after the setting", async () => {
      raiseProposal();
      const productId = await setDestination();
      await send("DELETE", `/api/products/${productId}`, undefined);

      const response = await setTreatment("1", { treatment: "accepted" });

      expect([
        response.status,
        db.values(sql`SELECT count(*) FROM work_items`),
      ]).toEqual([204, [[1]]]);
    });

    test("makes an item again after the deleted product is restored", async () => {
      raiseProposal();
      const productId = await setDestination();
      await send("DELETE", `/api/products/${productId}`, undefined);
      await send("POST", `/api/products/${productId}/restore`, {});

      const response = await setTreatment("1", { treatment: "accepted" });

      expect(response.status).toBe(200);
    });

    test("answers 404 and makes no item for a proposal that does not exist", async () => {
      await setDestination();

      const response = await setTreatment("7", { treatment: "accepted" });

      expect([
        response.status,
        db.values(sql`SELECT count(*) FROM work_items`),
      ]).toEqual([404, [[0]]]);
    });
  });

  test("rejects a destination whose product does not exist", async () => {
    const response = await send("PATCH", "/api/factory/settings", {
      auditItemDestination: { productId: "gone", repository: "acme/blog-web" },
    });

    expect([response.status, await response.json()]).toEqual([
      400,
      { errors: [{ field: "auditItemDestination", code: "invalid_value" }] },
    ]);
  });

  test("answers 204 when it changes the treatment", async () => {
    raiseProposal();

    expect((await setTreatment("1", { treatment: "dismissed" })).status).toBe(
      204,
    );
  });

  test("answers 404 for a proposal that does not exist", async () => {
    expect((await setTreatment("7", { treatment: "dismissed" })).status).toBe(
      404,
    );
  });
});

describe("assembled audit request API", () => {
  // 完了して、マージした PR を持つタスクを、プロダクトの中に足す。タスクの ID を返す。
  async function addMergedItem(): Promise<string> {
    return (await addMergedItemIn()).id;
  }

  // `addMergedItem` と同じ。プロダクトの ID と、`acme/web` の登録の ID も返す。
  async function addMergedItemIn(): Promise<{
    readonly id: string;
    readonly productId: string;
    readonly repositoryId: string;
  }> {
    const product = await addProductWithRepositories("ブログ");
    const id = await addItemWith(product.id, "acme/web");
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      result: "succeeded",
      prNumber: 7,
      mergeCommitSha: "a".repeat(40),
    });
    db.update(workItems)
      .set({ status: "done" })
      .where(eq(workItems.id, id))
      .run();
    db.insert(workItemStatusChanges)
      .values({
        workItemId: id,
        runId: "run-1",
        fromStatus: "in_review",
        toStatus: "done",
        changedAt: new Date("2026-12-04T10:00:00.000Z"),
        reason: "pr_merged",
        actor: "factory",
      })
      .run();
    return { id, productId: product.id, repositoryId: product.webId };
  }

  const AuditState = z.object({
    auditRequestable: z.boolean(),
    audit: z
      .object({ id: z.string(), number: z.number(), status: z.string() })
      .nullable(),
  });

  test("allows the request for a done item with a merged pull request", async () => {
    const id = await addMergedItem();

    expect(
      AuditState.parse(await get(`/api/work-items/${id}`)).auditRequestable,
    ).toBe(true);
  });

  test("answers 201 with the audit item that it added", async () => {
    const id = await addMergedItem();

    const response = await send("POST", `/api/work-items/${id}/audit`, {});

    expect([response.status, Object.keys(await response.json())]).toEqual([
      201,
      ["id", "number"],
    ]);
  });

  test("links the audit item from the item once it is added", async () => {
    const id = await addMergedItem();
    const added = z
      .object({ id: z.string(), number: z.number() })
      .parse(
        await (await send("POST", `/api/work-items/${id}/audit`, {})).json(),
      );

    expect(AuditState.parse(await get(`/api/work-items/${id}`)).audit).toEqual({
      id: added.id,
      number: added.number,
      status: "todo",
    });
  });

  test("stops allowing the request once the audit is added", async () => {
    const id = await addMergedItem();
    await send("POST", `/api/work-items/${id}/audit`, {});

    expect(
      AuditState.parse(await get(`/api/work-items/${id}`)).auditRequestable,
    ).toBe(false);
  });

  test("answers 409 already_audited for a second request", async () => {
    const id = await addMergedItem();
    await send("POST", `/api/work-items/${id}/audit`, {});

    const response = await send("POST", `/api/work-items/${id}/audit`, {});

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "already_audited" },
    ]);
  });

  test("answers 409 not_auditable for an item that is not done", async () => {
    const id = await addItem();

    const response = await send("POST", `/api/work-items/${id}/audit`, {});

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "not_auditable" },
    ]);
  });

  test("answers 404 for an item that was deleted", async () => {
    const id = await addMergedItem();
    await remove(id);

    const response = await send("POST", `/api/work-items/${id}/audit`, {});

    expect(response.status).toBe(404);
  });

  test("answers 409 repository_not_registered when the repository was removed from the product", async () => {
    const { id, productId, repositoryId } = await addMergedItemIn();
    await removeRepositoryOf(productId, repositoryId);

    const response = await send("POST", `/api/work-items/${id}/audit`, {});

    expect([response.status, await response.json()]).toEqual([
      409,
      { error: "Conflict", reason: "repository_not_registered" },
    ]);
  });

  test("writes no audit when the repository is not registered", async () => {
    const { id, productId, repositoryId } = await addMergedItemIn();
    await removeRepositoryOf(productId, repositoryId);
    await send("POST", `/api/work-items/${id}/audit`, {});

    expect(db.select().from(audits).all()).toEqual([]);
  });

  test("answers 201 while the setting of the audit is off", async () => {
    const id = await addMergedItem();
    // 前提: 設定は、既定の切のままである。
    z.object({ settings: z.object({ mergedAudit: z.literal(false) }) }).parse(
      await get("/api/factory"),
    );

    const response = await send("POST", `/api/work-items/${id}/audit`, {});

    expect(response.status).toBe(201);
  });

  test("answers 404 for an item that is not there", async () => {
    const response = await send(
      "POST",
      `/api/work-items/${crypto.randomUUID()}/audit`,
      {},
    );

    expect(response.status).toBe(404);
  });
});

describe("assembled start time API", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const daysAhead = (days: number) =>
    new Date(Date.now() + days * DAY_MS).toISOString();

  async function addScheduled(startAfter: string): Promise<string> {
    const added = await post({ title: "T", kind: "chore", startAfter });
    return z.object({ id: z.uuid() }).parse(await added.json()).id;
  }

  // 過ぎた開始日時を持つタスク。過ぎた日時は API が受けないので、保存先に直に書く。
  function passStartTime(id: string): string {
    const past = daysAhead(-1);
    db.update(workItems)
      .set({ startAfter: new Date(past) })
      .where(eq(workItems.id, id))
      .run();
    return past;
  }

  test("returns the start time in the list and the detail", async () => {
    const startAfter = daysAhead(2);

    const id = await addScheduled(startAfter);

    expect([
      await get("/api/work-items"),
      await get(`/api/work-items/${id}`),
    ]).toMatchObject([{ items: [{ startAfter }] }, { startAfter }]);
  });

  test("moves and removes the start time", async () => {
    const id = await addScheduled(daysAhead(2));
    const moved = daysAhead(3);

    expectNoContent(await patch(id, { startAfter: moved }));
    const afterMove = await get(`/api/work-items/${id}`);
    expectNoContent(await patch(id, { startAfter: null }));

    expect([afterMove, await get(`/api/work-items/${id}`)]).toMatchObject([
      { startAfter: moved },
      { startAfter: null },
    ]);
  });

  test.each([
    ["past", -1],
    ["beyond the limit", 367],
  ])("refuses a start time that is %s", async (_case, days) => {
    const response = await post({
      title: "T",
      kind: "chore",
      startAfter: daysAhead(days),
    });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: { errors: [{ field: "startAfter", code: "invalid_value" }] },
    });
  });

  test("refuses a start time without an offset", async () => {
    const response = await post({
      title: "T",
      kind: "chore",
      startAfter: "2026-12-24T17:00:00",
    });

    expect(await response.json()).toEqual({
      errors: [{ field: "startAfter", code: "invalid_type" }],
    });
  });

  test("changes another field of an item whose start time passed", async () => {
    const id = await addScheduled(daysAhead(2));
    const past = passStartTime(id);

    expectNoContent(await patch(id, { title: "New" }));

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "New",
      startAfter: past,
    });
  });

  test("keeps the start time while the item is held and released", async () => {
    const startAfter = daysAhead(2);
    const id = await addScheduled(startAfter);
    const send = (path: string) =>
      api.request(`/api/work-items/${id}/${path}`, {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: "{}",
      });

    expectNoContent(await send("hold"));
    const held = await get(`/api/work-items/${id}`);
    expectNoContent(await send("release"));

    expect([held, await get(`/api/work-items/${id}`)]).toMatchObject([
      { status: "on_hold", startAfter },
      { status: "todo", startAfter },
    ]);
  });
});

describe("assembled recording API", () => {
  async function added(body: Record<string, unknown>): Promise<string> {
    const response = await post({ title: "T", kind: "chore", ...body });
    return z.object({ id: z.uuid() }).parse(await response.json()).id;
  }

  const recordingOf = async (id: string) =>
    z
      .object({ recording: z.boolean() })
      .parse(await get(`/api/work-items/${id}`)).recording;

  test.each([
    ["on", { recording: true }, true],
    ["off", { recording: false }, false],
    ["left out", {}, false],
  ])(
    "returns the choice in the detail when it is %s",
    async (_case, body, expected) => {
      expect(await recordingOf(await added(body))).toBe(expected);
    },
  );

  test("changes the choice and keeps it when it is left out", async () => {
    const id = await added({});

    expectNoContent(await patch(id, { recording: true }));
    const turnedOn = await recordingOf(id);
    expectNoContent(await patch(id, { title: "New" }));
    const kept = await recordingOf(id);
    expectNoContent(await patch(id, { recording: false }));

    expect([turnedOn, kept, await recordingOf(id)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  test("refuses to change the choice after the item started", async () => {
    const id = await added({});
    db.update(workItems)
      .set({ status: "running" })
      .where(eq(workItems.id, id))
      .run();

    const response = await patch(id, { recording: true });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: { errors: [{ field: "recording", code: "locked" }] },
    });
  });

  test("refuses a choice that is not a boolean", async () => {
    const response = await post({ title: "T", kind: "chore", recording: null });

    expect(await response.json()).toEqual({
      errors: [{ field: "recording", code: "invalid_type" }],
    });
  });
});

describe("assembled design mockup API", () => {
  const RUN = "0190d1c2-aaaa-7bbb-8ccc-00000000000b";
  const AT = new Date("2026-12-25T09:00:00.000Z");

  // 設計と見本の記録を持つ実行のあるタスクを足す。
  async function addDesigned(result: MockupResult): Promise<string> {
    const id = await addItem();
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: RUN,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AT,
    });
    const base = { runId: RUN, costUsd: 0.4, activeMs: 1000, createdAt: AT };
    createSqliteRunDesignRepository(db).record({
      ...base,
      summary: "S",
      approach: "A",
      files: [],
      openQuestions: [],
    });
    createSqliteDesignMockupRepository(db).record({ ...base, ...result });
    return id;
  }

  const DRAWN: MockupResult = {
    outcome: "drawn",
    reason: null,
    html: "<p>Hi</p>",
    assumptions: ["The box is on the left."],
    openPoints: [],
  };

  const read = (id: string) =>
    api.request(`/api/work-items/${id}/runs/${RUN}/mockup`, {
      headers: HEADERS,
    });

  test("returns the HTML inside JSON, never as a page", async () => {
    const response = await read(await addDesigned(DRAWN));

    expect([
      response.status,
      response.headers.get("content-type"),
      await response.json(),
    ]).toEqual([200, "application/json", { html: "<p>Hi</p>" }]);
  });

  test("answers 404 for a mockup that could not be made", async () => {
    const id = await addDesigned({ outcome: "failed", reason: "no_mockup" });

    expect((await read(id)).status).toBe(404);
  });

  test("lists the outcome with the design of the run", async () => {
    const id = await addDesigned(DRAWN);

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          design: {
            mockup: {
              outcome: "drawn",
              reason: null,
              assumptions: ["The box is on the left."],
            },
            mockupVersion: 0,
            mockupRedoable: false,
          },
        },
      ],
    });
  });

  test("returns the revised mockup, and lists its version and its open points", async () => {
    const id = await addDesigned({ ...DRAWN, openPoints: ["Before?"] });
    const revisions = createSqliteMockupRevisionRepository(db);
    const number = insertMockupRevision(db, {
      runId: RUN,
      note: "Move the box.",
      places: [],
      requestedAt: AT,
    });
    revisions.finish({
      runId: RUN,
      number,
      costUsd: 0.2,
      activeMs: 1000,
      finishedAt: AT,
      outcome: "drawn",
      reason: null,
      html: "<p>Revised</p>",
      assumptions: [],
      openPoints: ["After?"],
    });

    expect(await (await read(id)).json()).toEqual({ html: "<p>Revised</p>" });
    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          design: {
            mockup: { outcome: "drawn", reason: null, assumptions: [] },
            mockupVersion: 1,
            openQuestions: ["After?"],
          },
        },
      ],
    });
  });
});

describe("assembled mockup redo API", () => {
  const at = new Date("2026-12-06T09:00:00.000Z");

  // 設計の門で止めた実行を持つタスクを足し、見本の直しを頼む。
  async function ask(note: string) {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: HELD_RUN_ID,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
      pattern: "design_first",
    });
    runs.update(HELD_RUN_ID, {
      startSha: "a".repeat(40),
      phase: "designing",
      result: "paused",
      pauseReason: "design_review",
      pausedAt: at,
    });
    const base = {
      runId: HELD_RUN_ID,
      costUsd: 0.5,
      activeMs: 4000,
      createdAt: at,
    };
    const designs = createSqliteRunDesignRepository(db);
    designs.record({
      ...base,
      summary: "S",
      approach: "A",
      files: [],
      openQuestions: [],
    });
    createSqliteDesignMockupRepository(db).record({
      ...base,
      outcome: "drawn",
      reason: null,
      html: "<p>Hi</p>",
      assumptions: [],
      openPoints: [],
    });
    db.update(workItems)
      .set({ status: "paused" })
      .where(eq(workItems.id, id))
      .run();
    const listed = () => get(`/api/work-items/${id}/runs`);
    const before = await listed();
    const response = await api.request(
      `/api/work-items/${id}/runs/${HELD_RUN_ID}/mockup-redo`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({
          digest: designs.findByRun(HELD_RUN_ID)?.digest,
          note,
          places: [
            {
              number: 2,
              label: "Hi\u202e",
              heading: null,
              tag: "p",
              nth: 1,
              html: "<p>Hi</p>",
            },
          ],
        }),
      },
    );
    return {
      response,
      before,
      after: await listed(),
      list: listed,
      read: () => get(`/api/work-items/${id}/runs/${HELD_RUN_ID}/mockup`),
    };
  }

  test("pauses the same run to revise the mockup, and lists the note without the HTML of the place", async () => {
    const { response, before, after } = await ask("  Move the box.\n");

    expect(response.status).toBe(200);
    expect(before).toMatchObject({
      items: [{ design: { mockupRedoable: true }, mockupRevisions: [] }],
    });
    expect(after).toMatchObject({
      items: [
        {
          pauseReason: "mockup_redo",
          resumeRequested: true,
          design: { mockupRedoable: false },
          mockupRevisions: [
            {
              number: 1,
              note: "Move the box.",
              places: [{ number: 2, label: "Hi", heading: null }],
              result: null,
              costUsd: 0,
              activeMs: 0,
              finishedAt: null,
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(after)).not.toContain("<p>Hi</p>");
  });

  // 画面が、直しについて出すもの。応答から、画面と同じ関数で決める。
  const RunsBody = z.object({ items: z.array(z.custom<Run>()) });
  function shownOf(body: unknown) {
    const runs = RunsBody.parse(body).items;
    const gate = gateOf(runs);
    const [run] = runs;
    return {
      gate: gate?.document,
      progress:
        gate === undefined ? mockupRevisionProgressText(runs) : undefined,
      notice:
        gate === undefined || run === undefined
          ? undefined
          : mockupRevisionNoticeOf(run.mockupRevisions, gate.content.redoable)
              ?.text,
      results: run?.mockupRevisions.map((revision) =>
        mockupRevisionResultText(revision, run.result),
      ),
      redoable: run?.design?.mockupRedoable,
    };
  }

  const GOING = "モックアップを直しています。終わると、設計の確認に戻ります。";
  const STOPPED =
    "モックアップの直しの途中で止まっています。再開すると、続きから直します。";

  // 直しを頼んだ実行が取りうる状態。一時停止は、理由と、再開を求めたかに分ける。
  // 終えていない直しがある間に、文書の確認(`requirements_review`、`design_review`)で止まることはない。確認の節が出るときは、文を重ねないことだけを確かめる。
  const OPEN_STATES = [
    ...RUN_RESULTS.filter((result) => result !== "paused").map(
      (result) => [result, null, false] as const,
    ),
    ...PAUSE_REASONS.flatMap((reason) => [
      ["paused", reason, false] as const,
      ["paused", reason, true] as const,
    ]),
  ];

  test.each(OPEN_STATES)(
    "shows what an open revision waits for (%s, %s, asked to resume: %p)",
    async (result, pauseReason, resumeRequested) => {
      const { after, list } = await ask("Move the box.");
      expect(shownOf(after).progress).toBe(GOING);
      createSqliteRunRepository(db).update(HELD_RUN_ID, {
        result,
        pauseReason,
        pausedAt: result === "paused" ? at : null,
        resumeRequestedAt: resumeRequested ? at : null,
      });

      const shown = shownOf(await list());

      const ended = result !== "running" && result !== "paused";
      expect(shown.progress).toBe(
        ended || shown.gate !== undefined
          ? undefined
          : result === "running" ||
              pauseReason === "mockup_redo" ||
              resumeRequested
            ? GOING
            : STOPPED,
      );
      expect([shown.notice, shown.redoable]).toEqual([undefined, false]);
      expect(shown.results).toEqual([
        result === "canceled"
          ? "中止しました"
          : ended
            ? "途中で終わりました"
            : "まだ終わっていません",
      ]);
    },
  );

  const NOT_REVISED = [
    ...[
      ...MOCKUP_FAILURE_REASONS,
      ...FAILURE_KINDS,
      "no_current_mockup" as const,
    ].map((reason) => ({ outcome: "failed", reason }) as const),
    ...MOCKUP_SKIP_REASONS.map(
      (reason) => ({ outcome: "skipped", reason }) as const,
    ),
    { outcome: "declined", reason: "The box stays." } as const,
  ];

  // 直しを終えて、設計の確認に戻す。
  function finish(revision: MockupRevisionResult) {
    createSqliteMockupRevisionRepository(db).finish({
      runId: HELD_RUN_ID,
      number: 1,
      costUsd: 0.2,
      activeMs: 1000,
      finishedAt: at,
      ...revision,
    });
    createSqliteRunRepository(db).update(HELD_RUN_ID, {
      result: "paused",
      pauseReason: "design_review",
      pausedAt: at,
      resumeRequestedAt: null,
    });
  }

  test.each(NOT_REVISED)(
    "goes back to the review with the reason, the mockup before it and another try ($outcome, $reason)",
    async (revision) => {
      const { list, read } = await ask("Move the box.");
      finish(revision);

      const shown = shownOf(await list());

      expect(shown).toMatchObject({
        gate: "design",
        progress: undefined,
        redoable: true,
      });
      expect(shown.notice).toMatch(
        revision.outcome === "declined"
          ? /^設計の文と食い違うため、直しませんでした。/
          : /^モックアップを直せませんでした（.+）。前のモックアップのまま承認できます。$/,
      );
      expect(await read()).toEqual({ html: "<p>Hi</p>" });
    },
  );

  test("goes back to the review with the revised mockup, and tells nothing more", async () => {
    const { list, read } = await ask("Move the box.");
    finish({
      outcome: "drawn",
      reason: null,
      html: "<p>Moved</p>",
      assumptions: [],
      openPoints: [],
    });

    expect(shownOf(await list())).toEqual({
      gate: "design",
      progress: undefined,
      notice: undefined,
      results: ["直しました"],
      redoable: true,
    });
    expect(await read()).toEqual({ html: "<p>Moved</p>" });
  });

  test.each(["", "a".repeat(2001)])(
    "answers 400 for a note that is empty or too long",
    async (note) => {
      const { response, after } = await ask(note);

      expect(response.status).toBe(400);
      expect(after).toMatchObject({
        items: [{ pauseReason: "design_review", mockupRevisions: [] }],
      });
    },
  );
});

describe("assembled run recording API", () => {
  const RUN = "0190d1c2-aaaa-7bbb-8ccc-00000000000a";
  const HEAD = "a".repeat(40);
  let video: string;

  beforeEach(() => {
    recordingDirs.runs = mkdtempSync(join(tmpdir(), "afk-api-recording-"));
    mkdirSync(join(recordingDirs.runs, RUN));
    video = join(recordingDirs.runs, RUN, "recording.webm");
  });

  afterEach(() => {
    rmSync(recordingDirs.runs, { recursive: true, force: true });
  });

  // 録れた記録を持つ実行のあるタスクを足す。
  async function addRecordedItem(): Promise<string> {
    const id = await addItem();
    const at = new Date("2026-12-06T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: RUN,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
    });
    createSqliteRunRecordingRepository(db).save({
      runId: RUN,
      headSha: HEAD,
      createdAt: at,
      state: "finished",
      outcome: "recorded",
      reason: null,
    });
    return id;
  }

  const read = (id: string) =>
    api.request(`/api/work-items/${id}/runs/${RUN}/recording`, {
      headers: HEADERS,
    });

  test("returns the recording of the run", async () => {
    const id = await addRecordedItem();
    writeFileSync(video, "video");

    const response = await read(id);

    expect([response.status, await response.text()]).toEqual([200, "video"]);
  });

  test("answers 404 for a symbolic link in the place of the recording", async () => {
    const id = await addRecordedItem();
    const secret = join(recordingDirs.runs, "secret");
    writeFileSync(secret, "secret");
    symlinkSync(secret, video);

    const response = await read(id);

    expect([response.status, await response.json()]).toEqual([
      404,
      { error: "Not Found" },
    ]);
  });

  test("lists the record with the run", async () => {
    const id = await addRecordedItem();

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        { recording: { headSha: HEAD, outcome: "recorded", reason: null } },
      ],
    });
  });
});

describe("assembled run screenshots API", () => {
  const RUN = "0190d1c2-aaaa-7bbb-8ccc-00000000000b";
  const PARENT_RUN = "0190d1c2-aaaa-7bbb-8ccc-00000000000c";
  const HEAD = "a".repeat(40);
  const AT = new Date("2026-12-06T09:00:00.000Z");
  const IMAGE = pngOf(1280, 800);
  const PARTIAL: ScreenshotResult = {
    outcome: "partial",
    reason: "missing_images",
    screens: [{ name: "設定", wide: true, narrow: false }],
  };
  let folder: string;

  beforeEach(() => {
    recordingDirs.runs = mkdtempSync(join(tmpdir(), "afk-api-screenshots-"));
    folder = join(recordingDirs.runs, RUN, "screenshots");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "1-wide.png"), IMAGE);
  });

  afterEach(() => {
    rmSync(recordingDirs.runs, { recursive: true, force: true });
  });

  async function addItemWithRun(runId: string): Promise<string> {
    const id = await addItem();
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: runId,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: `feature/${runId}`,
      startedAt: AT,
    });
    return id;
  }

  function saveScreenshots(
    mockupRunId: string,
    result: ScreenshotResult = PARTIAL,
  ): void {
    createSqliteRunScreenshotsRepository(db).save({
      runId: RUN,
      headSha: HEAD,
      mockupRunId,
      mockupApproved: true,
      createdAt: AT,
      state: "finished",
      ...result,
    });
  }

  const read = (id: string, path: string) =>
    api.request(`/api/work-items/${id}/runs/${RUN}/screenshots/${path}`, {
      headers: HEADERS,
    });

  test("returns the image that the record has", async () => {
    const id = await addItemWithRun(RUN);
    saveScreenshots(RUN);

    const response = await read(id, "1/wide");

    expect([response.status, await response.bytes()]).toEqual([200, IMAGE]);
  });

  test("answers 404 for an image that the record does not have, even with a file", async () => {
    const id = await addItemWithRun(RUN);
    saveScreenshots(RUN);
    writeFileSync(join(folder, "1-narrow.png"), IMAGE);
    writeFileSync(join(folder, "2-wide.png"), IMAGE);

    const statuses = await Promise.all(
      ["1/narrow", "2/wide"].map(async (path) => (await read(id, path)).status),
    );

    expect(statuses).toEqual([404, 404]);
  });

  test("answers 404 for a symbolic link in the place of the image", async () => {
    const id = await addItemWithRun(RUN);
    saveScreenshots(RUN);
    const other = join(recordingDirs.runs, "other.png");
    writeFileSync(other, IMAGE);
    rmSync(join(folder, "1-wide.png"));
    symlinkSync(other, join(folder, "1-wide.png"));

    expect((await read(id, "1/wide")).status).toBe(404);
  });

  test("answers 404 for the image and the mockup through another item", async () => {
    const id = await addItemWithRun(RUN);
    const other = await addItem();
    saveScreenshots(RUN);
    drawMockup(RUN);

    const statuses = await Promise.all(
      [
        [id, "1/wide"],
        [id, "mockup"],
        [other, "1/wide"],
        [other, "mockup"],
      ].map(
        async ([item, path]) => (await read(item ?? "", path ?? "")).status,
      ),
    );

    expect(statuses).toEqual([200, 200, 404, 404]);
  });

  // 見本は、設計を持つ実行だけが持てる。
  function drawMockup(runId: string): void {
    const base = { runId, costUsd: 0.4, activeMs: 1000, createdAt: AT };
    createSqliteRunDesignRepository(db).record({
      ...base,
      summary: "S",
      approach: "A",
      files: [],
      openQuestions: [],
    });
    createSqliteDesignMockupRepository(db).record({
      ...base,
      outcome: "drawn",
      reason: null,
      html: "<p>Parent</p>",
      assumptions: [],
      openPoints: [],
    });
  }

  test("gives a sub-item the mockup of its parent, and says that it is the parent's", async () => {
    await addItemWithRun(PARENT_RUN);
    drawMockup(PARENT_RUN);
    const id = await addItemWithRun(RUN);
    saveScreenshots(PARENT_RUN);

    const response = await read(id, "mockup");

    expect([response.status, await response.json()]).toEqual([
      200,
      { html: "<p>Parent</p>" },
    ]);
    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          screenshots: {
            headSha: HEAD,
            mockupApproved: true,
            mockupOfParent: true,
            ...PARTIAL,
          },
        },
      ],
    });
  });

  test("keeps the image when the mockup is gone", async () => {
    const id = await addItemWithRun(RUN);
    saveScreenshots("0190d1c2-aaaa-7bbb-8ccc-0000000000ff");

    expect([
      (await read(id, "mockup")).status,
      (await read(id, "1/wide")).status,
    ]).toEqual([404, 200]);
  });

  test("lists null for a run without a record", async () => {
    const id = await addItemWithRun(RUN);

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [{ screenshots: null }],
    });
  });

  test("lists null while the screens are captured", async () => {
    const id = await addItemWithRun(RUN);
    createSqliteRunScreenshotsRepository(db).save({
      runId: RUN,
      headSha: HEAD,
      mockupRunId: RUN,
      mockupApproved: true,
      createdAt: AT,
      state: "started",
    });

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [{ screenshots: null }],
    });
  });

  // 画面の決まり(`docs/ui/detail.md` の「実装した画面」)が言う文を、理由の値ごとに、本物の応答から確かめる。
  const CAUSES: Readonly<Record<ScreenshotReason, string>> = {
    no_script: "撮る画面の台本がなかったため",
    command_failed: "撮影のコマンドが失敗したため",
    timed_out: "撮影のコマンドが時間内に終わらなかったため",
    time_short: "実行の時間が足りなかったため",
    not_restored: "録画の後に作業のフォルダを元に戻せなかったため",
    no_list: "撮った画面の一覧を読めなかったため",
    no_images: "画像のファイルを用意できなかったため",
    missing_images: "画像のファイルがないか使えなかったため",
    unreadable_record: "撮影の記録を読めなかったため",
  };
  const REASONS = Object.keys(CAUSES).filter((value) =>
    isScreenshotReason(value),
  );

  async function listedScreenshots(
    result: ScreenshotResult,
  ): Promise<RunScreenshotsRecord> {
    const id = await addItemWithRun(RUN);
    saveScreenshots(RUN, result);
    // 画面と同じ型のクライアントで読む。
    const client = hc<AppType>("http://127.0.0.1", {
      headers: HEADERS,
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        api.request(input, init),
    });
    const response = await client.api["work-items"][":id"].runs.$get({
      param: { id },
    });
    if (!response.ok) throw new Error(`Unexpected status ${response.status}`);
    const record = (await response.json()).items[0]?.screenshots;
    if (record === null || record === undefined) {
      throw new Error("The run has no record of the screens");
    }
    return record;
  }

  test.each(REASONS)(
    "gives the screen the reason why there is no image (%s)",
    async (reason) => {
      const record = await listedScreenshots({
        outcome: "not_captured",
        reason,
        screens: null,
      });

      if (record.outcome !== "not_captured") throw new Error(record.outcome);
      expect(notCapturedText(record.reason)).toStartWith(CAUSES[reason]);
    },
  );

  test.each(REASONS)(
    "gives the screen the number of the missing images and the reason (%s)",
    async (reason) => {
      const record = await listedScreenshots({ ...PARTIAL, reason });

      if (record.outcome === "not_captured") throw new Error(record.outcome);
      expect(missingImagesText(record)).toBe(
        `2枚のうち1枚を撮れませんでした。${CAUSES[reason]}です。`,
      );
    },
  );

  test("gives the screen nothing to say about the images when all were captured", async () => {
    const record = await listedScreenshots({
      outcome: "captured",
      reason: null,
      screens: [{ name: "設定", wide: true, narrow: true }],
    });

    if (record.outcome === "not_captured") throw new Error(record.outcome);
    expect(missingImagesText(record)).toBeUndefined();
  });
});
