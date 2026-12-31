import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  spyOn,
  test,
} from "bun:test";

import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { AwaySummary, AwayView } from "@/server/application/away-summary";
import type { MetricsSeriesInput } from "@/server/application/get-metrics-series";
import type { RepeatedFailuresFilter } from "@/server/application/get-repeated-failures";
import type { WorkItemDetail } from "@/server/application/get-work-item";
import { createInFlightWork } from "@/server/application/in-flight-work";
import type { ListedRun } from "@/server/application/list-runs";
import type {
  SettingChangeList,
  SettingChangeListQuery,
} from "@/server/application/list-setting-changes";
import { failedQuery } from "@/server/application/loggable-error.test-support";
import { NOTHING_PENDING } from "@/server/application/nothing-pending";
import type { Run } from "@/server/application/ports/run-repository";
import { createListedRunFixture } from "@/server/application/run-fixture.test-support";
import type { AuditDefect } from "@/server/domain/audit-defect";
import type {
  AuditProposalDetail,
  AuditProposalReport,
} from "@/server/domain/audit-proposal";
import type { GithubEntryOrigin } from "@/server/domain/change-request";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { FinishedDesignRefutation } from "@/server/domain/design-refutation";
import {
  EXTENSION_RECORD_KINDS,
  EXTENSION_STAGES,
} from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import type { InvestigationReport } from "@/server/domain/investigation";
import {
  computeMetrics,
  type Metrics,
  type MetricsPeriod,
  toSeriesMetrics,
} from "@/server/domain/metrics";
import { computeAspectMetrics } from "@/server/domain/metrics-aspects";
import { computeStopReasons } from "@/server/domain/metrics-failures";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import {
  computeSendBacks,
  EMPTY_SEND_BACK_INPUT,
} from "@/server/domain/metrics-send-backs";
import type { RepeatedFailures } from "@/server/domain/repeated-failures";
import type { UpdateView } from "@/server/domain/update-run";
import type { FieldError } from "@/server/domain/validation";
import type { WorkFilter } from "@/server/domain/work-filter";
import { createApi } from "@/server/presentation/api";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import type { WorkLog, WorkLogEntry } from "@/shared/api-types";
import { COUNT_LIMIT_DEFAULTS } from "@/shared/count-limits.test-support";
import { LIMIT_DEFAULTS } from "@/shared/stage-limits.test-support";

const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const LOGIN_COMMAND = "CLAUDE_CONFIG_DIR=/data/login claude auth login";
const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");
const HOST = { Host: "127.0.0.1:3000" };
const ANCHOR = "0192ce07-8c4f-7d66-afec-2482b5c9b03d";
const REPOSITORY_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03e";

const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b040";
const STARTED_AT = new Date("2026-12-04T09:00:00.000Z");
const FINISHED_AT = new Date("2026-12-04T09:40:00.000Z");
const SHA = "a".repeat(40);

// 進行中の実行。終わりの時刻と拡張の記録は、まだない。
const RUNNING_RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: RUN_ID,
  workItemId: ID,
  attempt: 1,
  repository: "acme/blog",
  branch: "feature/afk-12",
  startedAt: STARTED_AT,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  closeReason: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

// 状況のタブに並べる形の、進行中の実行。PR はまだない。
const LISTED_RUN = createListedRunFixture(STARTED_AT)(RUNNING_RUN);

const EXTENSION_RECORD = [
  {
    kind: "instructions",
    name: "instructions.md",
    stage: "factory",
    sha: null,
  },
  { kind: "skill", name: "lint", stage: "repository", sha: SHA },
];

const HELD_HEAD = "b".repeat(40);
// 画面が読む型(`@/shared/api-types`)で書き、応答の型が、この形を受け入れることも確かめる。
const WORK_LOG_TOOL: WorkLogEntry = {
  kind: "tool",
  id: "310:0",
  at: "2026-12-05T08:25:27.422Z",
  name: "Bash",
  summary: { text: "ls", form: "code" },
  description: null,
  input: "command: ls",
  inputCut: false,
  result: {
    head: "a.ts",
    tail: null,
    error: false,
    recovered: false,
    nonText: false,
  },
  nested: false,
};

const WORK_LOG: WorkLog = {
  entries: [
    {
      kind: "launch",
      id: "0:0",
      at: "2026-12-05T08:25:24.287Z",
      label: "implementing",
      calls: null,
    },
    WORK_LOG_TOOL,
  ],
  headCut: false,
};

const CI_FILE_LIST = {
  head: HELD_HEAD,
  files: [
    {
      path: ".github/workflows/ci.yml",
      change: "modified",
      kind: "file",
      modeChange: null,
      added: 1,
      deleted: 1,
      binary: false,
      large: false,
      link: null,
      submodule: null,
    },
  ],
  omitted: 0,
} as const;

type AddInput = Parameters<ApiUseCases["addWorkItem"]>[0];
type AddEntry = Parameters<ApiUseCases["addWorkItem"]>[1];
type UpdateCall = Parameters<ApiUseCases["updateWorkItem"]>;

const METRICS: Metrics = {
  pullRequestCount: 2,
  mergedCount: 1,
  closedCount: 1,
  closeReasonCounts: {
    intent: 0,
    approach: 1,
    defect: 0,
    too_big: 0,
    other: 0,
    unset: 0,
  },
  mergedUntouched: { numerator: 0, denominator: 2 },
  mergedWithoutHumanCommits: { numerator: 0, denominator: 2 },
  postMergeCiFailures: { numerator: 0, denominator: 1 },
  laterDefects: { numerator: 0, denominator: 1 },
  humanCommitTotal: 1,
  humanChangeRequestTotal: 0,
  findingRevisionTotal: 0,
  humanInputTotal: 0,
  uncountedMergeCount: 0,
  averageFixCount: 0,
  stoppedRuns: { numerator: 1, denominator: 4 },
  retryCount: 1,
  medianMsToPullRequest: 60_000,
  medianMsInReview: 120_000,
  costUsdPerMerge: null,
  activeMsPerMerge: null,
  spending: {
    totalUsd: 21.5,
    byWork: { implementation: 12, review: 7.5, investigation: 0, audit: 2 },
  },
  reviews: {
    count: 3,
    executedCount: 1,
    readOnlyCount: 2,
    costUsdPerReview: 1,
    costUsdPerExecutedReview: 2,
    costUsdPerReadOnlyReview: 0.5,
    activeMsPerReview: 120_000,
    findingCounts: { must: 1, nits: 0, imo: 2, q: 1 },
    mustDepthCounts: { reproduced: 0, traced: 1, guessed: 0, unrecorded: 0 },
    findingTotal: 4,
    withoutFindings: { numerator: 1, denominator: 3 },
    withMust: { numerator: 1, denominator: 3 },
    findingOutcomes: {
      handedOffCount: 3,
      counts: {
        fixed: 1,
        declined: 1,
        answered: 0,
        failed: 0,
        fixing: 1,
        undetermined: 0,
      },
      countsByLabel: {
        must: {
          fixed: 1,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
        imo: {
          fixed: 0,
          declined: 1,
          answered: 0,
          failed: 0,
          fixing: 1,
          undetermined: 0,
        },
        nits: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
        q: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
      },
    },
  },
  // 区分は、数字の形だけを確かめるので、PR もレビューもない期間の区分にする。
  byChange: computeMetrics({
    pullRequests: [],
    startedRuns: [],
    retryCount: 0,
    mergedItemRuns: [],
    reviews: [],
    handedOffFindings: [],
    prePrReviews: { records: [], atPullRequests: [], pairs: [] },
    modelCalls: {
      launches: 0,
      launchesWithRecords: 0,
      models: [],
      byEffort: [],
      totals: {
        models: 0,
        groups: 0,
        requests: 0,
        failures: 0,
        costUsdMicros: null,
      },
    },
    sendBacks: EMPTY_SEND_BACK_INPUT,
    auditAspects: [],
    droppedAspects: [],
    spending: [],
    failures: NO_FAILURE_RECORDS,
    internalErrorCounts: [],
  }).byChange,
  prePrReviews: computeMetrics({
    pullRequests: [],
    startedRuns: [],
    retryCount: 0,
    mergedItemRuns: [],
    reviews: [],
    handedOffFindings: [],
    prePrReviews: { records: [], atPullRequests: [], pairs: [] },
    modelCalls: {
      launches: 0,
      launchesWithRecords: 0,
      models: [],
      byEffort: [],
      totals: {
        models: 0,
        groups: 0,
        requests: 0,
        failures: 0,
        costUsdMicros: null,
      },
    },
    sendBacks: EMPTY_SEND_BACK_INPUT,
    auditAspects: [],
    droppedAspects: [],
    spending: [],
    failures: NO_FAILURE_RECORDS,
    internalErrorCounts: [],
  }).prePrReviews,
  modelCalls: {
    launches: 5,
    launchesWithRecords: 4,
    models: [
      { model: "claude-opus-4-8", requests: 12, failures: 1, costUsd: 3.5 },
      { model: "claude-haiku-4-5", requests: 30, failures: 0, costUsd: null },
      { model: null, requests: 2, failures: 0, costUsd: 0 },
    ],
    others: { models: 12, requests: 20, failures: 1, costUsd: 0.5 },
    byEffort: {
      rows: [
        {
          model: "claude-opus-4-8",
          effort: "high",
          requests: 8,
          failures: 0,
          costUsd: 2.5,
        },
        {
          model: "claude-opus-4-8",
          effort: null,
          requests: 4,
          failures: 1,
          costUsd: 1,
        },
        {
          model: "claude-haiku-4-5",
          effort: "medium",
          requests: 30,
          failures: 0,
          costUsd: null,
        },
        { model: null, effort: null, requests: 2, failures: 0, costUsd: 0 },
      ],
      others: { groups: 13, requests: 20, failures: 1, costUsd: 0.5 },
    },
  },
  internalErrors: {
    count: 3,
    recording: "partial",
    since: "2026-12-05T15:00:00.000Z",
  },
  unexpectedStops: { count: null, recording: "none", since: null },
  stopReasons: computeStopReasons([
    {
      result: "failed",
      pausedByFactory: false,
      failureKind: "checks_failed",
      awaitedInput: true,
    },
  ]),
  internalErrorGroups: {
    rows: [{ source: "github", kind: "gh_network", count: 2 }],
    others: { kinds: 1, count: 1 },
  },
  byAspect: computeAspectMetrics({
    reviews: [],
    prePrReviews: [],
    dropped: [],
    audits: [],
  }),
  sendBacks: computeSendBacks({
    ...EMPTY_SEND_BACK_INPUT,
    gateRedos: ["design_gate_to_requirements"],
    gateArrivals: { requirements: 3, design: 2 },
    changeRequestKinds: [["screen", "review_comment"]],
    pullRequestRedos: ["approach"],
    pullRequestsInReview: 4,
  }),
};

const SETTING_CHANGES: SettingChangeList = {
  items: [
    {
      id: 2,
      scope: "factory",
      targetId: null,
      targetLabel: null,
      key: "autoRun",
      before: true,
      after: false,
      changedAt: new Date("2026-12-10T01:00:00.000Z"),
      actor: "human",
      entry: "mcp",
    },
  ],
  hasMore: true,
};

const REPEATED_FAILURES: RepeatedFailures = {
  threshold: 3,
  groups: [
    {
      repository: "acme/web",
      failureKind: "checks_failed",
      failedCheck: "lint",
      runCount: 3,
      workItemCount: 2,
      lastFailedAt: new Date("2026-12-03T01:00:00.000Z"),
      claudeCodeVersions: ["2.1.348", "2.1.349"],
      evidence: [
        {
          workItemId: ID,
          runId: "run-3",
          attempt: 2,
          startedAt: new Date("2026-12-03T00:00:00.000Z"),
        },
      ],
    },
  ],
};

const AUDIT_PROPOSALS: AuditProposalReport = {
  audits: { total: 4, clean: 1, found: 2, unreadable: 0 },
  proposals: [
    {
      number: 3,
      title: "Show the diff to the review",
      stage: "レビュー",
      treatment: "open",
      count: 2,
      severity: "moderate",
      firstAt: new Date("2026-12-01T01:00:00.000Z"),
      lastAt: new Date("2026-12-03T01:00:00.000Z"),
      evidence: [
        {
          workItemId: "audit-41",
          workItemNumber: 41,
          pullRequest: "acme/web#7",
          severity: "moderate",
          fixTarget: "ファクトリーの仕組み",
          at: new Date("2026-12-03T01:00:00.000Z"),
        },
      ],
      workItem: { id: "item-90", number: 90, status: "todo", finishedAt: null },
      recurrences: 0,
    },
  ],
};

const AUDIT_DEFECT: AuditDefect = {
  number: 5,
  severity: "moderate",
  treatment: "open",
  title: "Saving twice loses the text",
  body: "Press save twice.",
  references: ["src/a.ts:3"],
  at: new Date("2026-12-03T01:00:00.000Z"),
  audit: { id: "audit-41", number: 41 },
  pullRequest: "acme/web#7",
  originId: "item-7",
  product: { id: "product-a", name: "Blog" },
  repository: "acme/web",
  workItem: null,
};

const AUDIT_PROPOSAL: AuditProposalDetail = {
  number: 3,
  title: "Show the diff to the review",
  stage: "レビュー",
  treatment: "accepted",
  count: 2,
  severity: "moderate",
  workItem: {
    id: "item-90",
    number: 90,
    status: "done",
    finishedAt: new Date("2026-12-02T01:00:00.000Z"),
  },
  recurrences: 1,
  findings: [
    {
      workItemId: "audit-41",
      workItemNumber: 41,
      pullRequest: "acme/web#7",
      severity: "moderate",
      at: new Date("2026-12-03T01:00:00.000Z"),
      text: { title: "The diff is missing", body: "Nobody read it." },
    },
    {
      workItemId: "audit-40",
      workItemNumber: 40,
      pullRequest: null,
      severity: "minor",
      at: new Date("2026-12-01T01:00:00.000Z"),
      text: null,
    },
  ],
};

const AWAY_VIEW: AwayView = {
  id: "0194a1b2-0000-7000-8000-000000000001",
  startedAt: new Date("2026-12-20T00:00:00.000Z"),
  turnsOffAutoRun: true,
  counts: { turns: 1, progress: 2 },
};

const AWAY_SUMMARY: AwaySummary = {
  id: AWAY_VIEW.id,
  startedAt: AWAY_VIEW.startedAt,
  endedAt: new Date("2026-12-20T02:00:00.000Z"),
  turns: [
    {
      workItemId: "0194a1b2-0000-7000-8000-000000000010",
      number: 5,
      title: "Show the stock",
      kind: "feature",
      status: "in_review",
      productName: "Store",
      pullRequest: {
        number: 214,
        url: "https://github.com/acme/store/pull/214",
      },
      changeSummary: {
        fileCount: 8,
        addedLines: 412,
        deletedLines: 96,
        binaryFileCount: 0,
        productionLines: null,
        flags: [{ kind: "migrations", count: 1 }],
      },
      contradicted: true,
      failureKind: null,
      pauseReason: null,
      postMergeProblem: "ci_failed",
      splitParent: false,
      at: new Date("2026-12-20T01:00:00.000Z"),
    },
  ],
  progress: [],
  notices: [
    { kind: "limit", limitedMs: 60_000 },
    { kind: "update", from: "v0.31.0", to: "v0.32.0" },
    { kind: "defect", count: 1 },
    { kind: "proposal", count: 2 },
    { kind: "scheduled_checks", counts: [{ outcome: "passed", count: 3 }] },
  ],
  work: { workMs: 120_000, costUsd: 1.5 },
  transitions: 4,
};

const DOCKER_OVERVIEW = {
  installed: true,
  version: "0.57.0",
  problem: null,
  sandboxes: [
    {
      id: "run-1",
      workItem: { id: "item-1", number: 1, title: "Add a form" },
      sandbox: { state: "stopped" },
      diskBytes: 1_200_000_000,
    },
  ],
  diskBytes: 5_100_000_000,
} as const;

const DATA_LOCATION = {
  database: { path: "/data/afktory.db", bytes: 2_200_000 },
  workspace: { path: "/data", lastBytes: 3_300_000_000 },
  freeBytes: 418_000_000_000,
};

function fakeUseCases(overrides: Partial<ApiUseCases> = {}): ApiUseCases {
  return {
    addWorkItem: () => ({ ok: true, value: { id: ID } }),
    answerQuestion: async () => ({
      ok: false,
      refusal: { reason: "assistant_busy" },
    }),
    checkWorkItemReadiness: async () => ({
      ok: true,
      value: { items: [], agent: "judged" },
    }),
    listWorkItems: () => ({
      items: [],
      doneCount: 0,
      doneCountByProduct: new Map(),
    }),
    listFinishedWorkItems: () => ({ items: [], hasMore: false }),
    listFinishedWorks: () => ({ works: [], hasMore: false }),
    listOpenMatches: () => [],
    savedFilters: {
      list: () => [],
      add: () => ({ ok: true, id: ID }),
      update: () => ({ ok: true }),
      remove: () => true,
    },
    getWorkItem: () => undefined,
    updateWorkItem: () => ({ ok: true }),
    deleteWorkItem: () => ({ ok: true }),
    restoreWorkItem: () => ({ ok: true }),
    moveWorkItem: () => ({ ok: true }),
    addProduct: () => ({ ok: true, value: { id: ID } }),
    listProducts: () => [],
    listRepositorySetups: () => [],
    getProduct: () => undefined,
    renameProduct: () => ({ ok: true }),
    setProductIssueLabel: () => ({ ok: true }),
    setProductRunLimits: () => ({ ok: true }),
    deleteProduct: () => ({ ok: true }),
    restoreProduct: () => ({ ok: true }),
    addRepository: async () => ({ ok: true, value: { id: REPOSITORY_ID } }),
    removeRepository: () => ({ ok: true }),
    restoreRepository: async () => ({ ok: true }),
    setProductExtension: async () => ({ ok: true }),
    createExtensionRepository: async () => ({
      ok: true,
      fullName: "kumo-labs/blog-extension",
      templatePushed: true,
    }),
    clearProductExtension: () => ({ ok: true }),
    recheckProductExtension: async () => ({ ok: true }),
    recheckRepository: async () => ({ ok: true }),
    listAllScheduledChecks: () => [],
    listScheduledChecks: () => [],
    refreshScheduledChecks: async () => ({ ok: true }),
    saveScheduledCheck: async () => ({ ok: true }),
    deleteScheduledCheck: () => ({ ok: true }),
    requestScheduledCheck: () => ({ ok: true }),
    listRepositoryCandidates: async () => ({
      ok: true,
      value: { fetchedAt: CREATED_AT, candidates: [] },
    }),
    getFactory: async () => ({
      settings: DEFAULT_FACTORY_SETTINGS,
      login: { loggedIn: false, expiresAt: null, command: LOGIN_COMMAND },
      usage: null,
      usageBlockingWindow: null,
      running: false,
      inFlight: false,
      holdUntilMs: null,
      idleReason: null,
      inReviewCount: 0,
      pausedCount: 0,
      awaitingInputCount: 0,
      gateReviewCount: 0,
      inputQueuedCount: 0,
      configsUnread: false,
      usageLimitEndsAtMs: null,
      fixLimit: 2,
      blocked: [],
      attention: [],
      version: { commit: null, tag: null },
      update: { kind: "not-service" },
      githubIntake: {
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
      },
      away: null,
      checkablePullRequests: [],
      hasLastAway: false,
      scheduledChecks: "none",
    }),
    updateFactorySettings: () => ({
      ok: true,
      value: DEFAULT_FACTORY_SETTINGS,
    }),
    setFactoryHold: () => Date.parse("2026-12-18T09:01:30.000Z"),
    clearFactoryHold: () => {},
    reserveUpdate: async () => ({
      ok: true,
      view: { kind: "waiting", tag: "v0.22.0" },
    }),
    cancelUpdate: () => ({ ok: true }),
    signIn: {
      openScreen: async () => "opened",
      issueCode: () => "code",
      exchange: () => ({ kind: "ok", key: "key" }),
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
      allow: () => true,
      refuse: () => undefined,
      remove: () => true,
    },
    readGithubNow: () => ({
      issues: {
        enabled: true,
        reading: true,
        held: false,
        lastReadAt: null,
        failed: false,
        failures: [],
      },
      pullRequests: {
        enabled: false,
        reading: false,
        held: false,
        lastReadAt: new Date("2026-12-18T09:00:00.000Z"),
        failed: true,
        failures: [
          { target: "repository", name: "acme/blog", reason: "gh_network" },
        ],
      },
    }),
    noteScreenUse: () => undefined,
    startAway: () => AWAY_VIEW,
    returnFromAway: () => ({ ok: false, reason: "not_found" }),
    getLastAway: () => null,
    getDataLocation: async () => DATA_LOCATION,
    getDockerOverview: async () => DOCKER_OVERVIEW,
    getWorkspaceUsage: async () => ({ workspaceBytes: 4_400_000_000 }),
    listLeftoverIssues: () => [],
    listRuns: () => [],
    retryWorkItem: async () => ({ ok: true }),
    confirmWorkItem: () => ({ ok: true }),
    requestReviewPost: async () => ({ ok: true }),
    requestRereview: async () => ({ ok: true }),
    requestMergedAudit: () => ({
      ok: true,
      item: { id: "audit-id", number: 12 },
    }),
    acknowledgeIssueChanges: () => ({ ok: true }),
    continueWorkItem: async () => ({ ok: true }),
    completeNoChange: async () => ({ ok: true }),
    decideLeftoverIssue: () => ({ ok: true }),
    closeAndRetryWorkItem: async () => ({ ok: true }),
    closeAndCancelWorkItem: async () => ({ ok: true }),
    pauseWorkItem: () => ({ ok: true }),
    holdWorkItem: () => ({ ok: true }),
    releaseWorkItem: () => ({ ok: true }),
    resumeWorkItem: () => ({ ok: true }),
    cancelWorkItem: () => ({ ok: true }),
    uncancelWorkItem: async () => ({ ok: true }),
    listCiFiles: async () => ({ ok: true, value: CI_FILE_LIST }),
    readCiFile: async () => ({
      ok: true,
      value: {
        kind: "text",
        before: "on: push\n",
        after: "on: pull_request\n",
      },
    }),
    readWorkLog: async () => ({ ok: true, value: WORK_LOG }),
    getRunSandbox: async () => ({ sandbox: null }),
    readRecording: async () => undefined,
    readDesignMockup: () => undefined,
    readScreenshot: async () => undefined,
    readScreenshotMockup: () => undefined,
    addWorkItemWithImages: () => ({ ok: true, value: { id: ID } }),
    readWorkItemImage: () => undefined,
    removeWorkItemImage: () => ({ ok: true }),
    approvePush: async () => ({ ok: true }),
    approveGateDocument: async () => ({ ok: true }),
    redoGateDocument: async () => ({ ok: true }),
    redoMockup: async () => ({ ok: true }),
    recordCloseReason: () => ({ ok: true }),
    requestChanges: () => ({ ok: true }),
    requestConflictResolution: () => ({ ok: true }),
    withdrawChangeRequest: () => ({ ok: true }),
    getMetrics: () => METRICS,
    getMetricsSeries: () => ({
      ok: true,
      value: {
        by: "day",
        buckets: [
          {
            since: "2026-12-06",
            until: "2026-12-06",
            metrics: toSeriesMetrics(METRICS),
          },
        ],
      },
    }),
    getRepeatedFailures: () => REPEATED_FAILURES,
    getAuditProposals: () => AUDIT_PROPOSALS,
    getAuditProposal: () => AUDIT_PROPOSAL,
    getAuditProposalDraft: () => ({
      ok: true,
      value: { title: "Show the diff to the review", description: "Body" },
    }),
    setAuditProposalTreatment: () => ({ ok: true, workItem: undefined }),
    getAuditDefects: () => [AUDIT_DEFECT],
    getAuditDefect: () => AUDIT_DEFECT,
    setAuditDefectTreatment: () => ({ ok: true, workItem: undefined }),
    listSettingChanges: () => SETTING_CHANGES,
    ...overrides,
  };
}

type Init = {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
};

// 状態と本文を1つの値にまとめ、1つのアサーションで確かめる。
async function send(
  useCases: ApiUseCases,
  path: string,
  init: Init = {},
): Promise<{ status: number; body: unknown }> {
  const response = await createApi(useCases).request(path, {
    ...init,
    headers: { ...HOST, ...init.headers },
  });
  return { status: response.status, body: await response.json() };
}

function post(body: string): Init {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  };
}

function patch(body: string, contentType = "application/json"): Init {
  return {
    method: "PATCH",
    headers: { "Content-Type": contentType },
    body,
  };
}

function remove(headers: Readonly<Record<string, string>> = {}): Init {
  return { method: "DELETE", headers };
}

function restore(body = "{}", contentType = "application/json"): Init {
  return {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  };
}

function move(body: string, contentType = "application/json"): Init {
  return {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  };
}

// 204 は本文を持たないので、状態だけを返す。
async function statusOf(
  useCases: ApiUseCases,
  path: string,
  init: Init,
): Promise<number> {
  const response = await createApi(useCases).request(path, {
    ...init,
    headers: { ...HOST, ...init.headers },
  });
  return response.status;
}

const VALID_BODY = {
  title: "Add a work item",
  kind: "feature",
  description: "",
};

describe("GET /api/work-items", () => {
  test("returns the summaries in order", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "mcp",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "todo",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: null,
            run: null,
            startBlocker: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "none",
            effectiveRepository: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            number: 12,
            kind: "feature",
            title: "Add a work item",
            source: "mcp",
            status: "todo",
            productId: null,
            createdAt: "2026-12-01T09:00:00.123Z",
            finishedAt: null,
            run: null,
            startBlocker: null,
            startAfter: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            repository: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: {},
      },
    });
  });

  // CLI の補完は、この欄を読んで、サブタスクに分けた親を候補から外す。
  test("passes through that the item is a split parent", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "mcp",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "awaiting_children",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: null,
            run: null,
            startBlocker: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: true,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "none",
            effectiveRepository: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result.body).toMatchObject({
      items: [{ id: ID, splitParent: true }],
    });
  });

  test("returns only the summary of the latest run", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "failed",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: "acme/blog",
            run: {
              ...RUNNING_RUN,
              phase: "fixing",
              fixCount: 1,
              result: "failed",
              failureKind: "checks_failed",
              failureDetail: "detail",
              finishedAt: FINISHED_AT,
              activeMs: 480_000,
              prNumber: 7,
              prUrl: "https://github.com/acme/blog/pull/7",
              pauseReason: null,
              resumeRequested: false,
              pausedMs: 0,
            },
            startBlocker: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "none",
            effectiveRepository: "acme/blog",
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            number: 12,
            kind: "feature",
            title: "Add a work item",
            source: "ui",
            status: "failed",
            productId: null,
            createdAt: "2026-12-01T09:00:00.123Z",
            finishedAt: null,
            run: {
              phase: "fixing",
              fixCount: 1,
              result: "failed",
              failureKind: "checks_failed",
              limitStop: null,
              startedAt: "2026-12-04T09:00:00.000Z",
              prNumber: 7,
              prUrl: "https://github.com/acme/blog/pull/7",
              pauseReason: null,
              resumeRequested: false,
              activeMs: 480_000,
              pausedMs: 0,
              resumesAt: null,
              stopResume: "none",
              originRunId: null,
            },
            startBlocker: null,
            startAfter: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            repository: "acme/blog",
          },
        ],
        doneCount: 0,
        doneCountByProduct: {},
      },
    });
  });

  test("tells in the summary of the latest run that the factory resumes it after a stop", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "paused",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: "acme/blog",
            run: {
              ...RUNNING_RUN,
              result: "paused",
              pauseReason: "factory_stopped",
              pausedAt: STARTED_AT,
            },
            startBlocker: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "will_resume",
            effectiveRepository: "acme/blog",
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result.body).toMatchObject({
      items: [{ run: { stopResume: "will_resume" } }],
    });
  });

  test("tells that a change request is queued and which run the latest run revises", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "in_review",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: "acme/blog",
            run: { ...RUNNING_RUN, originRunId: "run-0", result: "failed" },
            startBlocker: null,
            effectiveRepository: "acme/blog",
            changeRequestQueued: true,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "none",
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toMatchObject({
      body: {
        items: [{ changeRequestQueued: true, run: { originRunId: "run-0" } }],
      },
    });
  });

  test("tells that the pull request of a row in the list conflicts", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "in_review",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: "acme/blog",
            run: RUNNING_RUN,
            startBlocker: null,
            effectiveRepository: "acme/blog",
            changeRequestQueued: false,
            pullRequestConflicting: true,
            pullRequestCiFailed: true,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "none",
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toMatchObject({
      body: {
        items: [{ pullRequestConflicting: true, pullRequestCiFailed: true }],
      },
    });
  });

  test("tells which work each item of the list belongs to", async () => {
    const parent = {
      id: "parent",
      number: 9,
      title: "Split parent",
      status: "awaiting_children",
    } as const;
    const listed = {
      id: ID,
      source: "ui",
      number: 12,
      title: "Add a work item",
      kind: "feature",
      status: "todo",
      position: 0,
      createdAt: CREATED_AT,
      effectiveProductId: null,
      finishedAt: null,
      repository: null,
      run: null,
      startBlocker: null,
      changeRequestQueued: false,
      pullRequestConflicting: false,
      pullRequestCiFailed: false,
      issueChanged: false,
      postMergeProblem: null,
      childrenProgress: null,
      splitParent: false,
      inputState: null,
      findingFixWait: null,
      continuationWait: null,
      findingFixOrigin: null,
      blockedBy: [],
      factoryWait: null,
      cautioned: false,
      stopResume: "none",
      effectiveRepository: null,
      turn: null,
    } as const;
    const origin = {
      id: "origin",
      number: 10,
      title: "Reviewed item",
      status: "in_review",
      productId: "p-1",
    } as const;
    const places = [
      { parent, origin: null, children: null },
      { parent: null, origin: { ...origin, parent }, children: null },
      {
        parent: null,
        origin: { ...origin, parent: null },
        children: [parent],
      },
    ];
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: places.map((place) => ({ ...listed, ...place })),
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toMatchObject({ body: { items: places } });
  });

  test("returns the start blocker of a waiting item", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "todo",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: null,
            run: null,
            startBlocker: "no_product",
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
            stopResume: "none",
            effectiveRepository: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toMatchObject({
      body: { items: [{ startBlocker: "no_product" }] },
    });
  });
});

describe("GET /api/work-items counts", () => {
  test("returns the number of finished items in all and per product", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [],
        doneCount: 5,
        doneCountByProduct: new Map([[ID, 3]]),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: { items: [], doneCount: 5, doneCountByProduct: { [ID]: 3 } },
    });
  });
});

describe("GET /api/work-items/finished-works", () => {
  test("lists the works with their sub-items", async () => {
    const queries: Parameters<ApiUseCases["listFinishedWorks"]>[0][] = [];
    const useCases = fakeUseCases({
      listFinishedWorks: (query) => {
        queries.push(query);
        return {
          works: [
            {
              ...NOTHING_PENDING,
              id: ID,
              source: "ui",
              number: 12,
              title: "The parent",
              kind: "feature",
              status: "awaiting_children",
              position: 0,
              createdAt: CREATED_AT,
              effectiveProductId: ID,
              finishedAt: null,
              repository: null,
              run: null,
              splitParent: true,
              parent: null,
              childrenProgress: {
                done: 1,
                total: 2,
                stalled: false,
                trashed: false,
              },
              children: [
                { id: "child", number: 13, title: "A child", status: "done" },
              ],
            },
          ],
          hasMore: true,
        };
      },
    });

    const result = await send(
      useCases,
      `/api/work-items/finished-works?limit=5&productId=${ID}&filter=${encodeURIComponent('[{"field":"routine","is":false}]')}`,
    );

    expect([queries, result]).toEqual([
      [
        {
          limit: 5,
          productId: ID,
          filter: [{ field: "routine", is: false }],
        },
      ],
      {
        status: 200,
        body: {
          works: [
            expect.objectContaining({
              id: ID,
              status: "awaiting_children",
              children: [
                { id: "child", number: 13, title: "A child", status: "done" },
              ],
            }),
          ],
          hasMore: true,
        },
      },
    ]);
  });

  test("refuses a filter that it cannot read", async () => {
    const result = await send(
      fakeUseCases({}),
      "/api/work-items/finished-works?filter=work",
    );

    expect(result.status).toBe(400);
  });
});

describe("GET /api/work-items/open-matches", () => {
  test("tells the ids of the items that match", async () => {
    const filters: WorkFilter[] = [];
    const useCases = fakeUseCases({
      listOpenMatches: (filter) => {
        filters.push(filter);
        return [ID];
      },
    });

    const result = await send(
      useCases,
      `/api/work-items/open-matches?filter=${encodeURIComponent('[{"field":"kind","values":["bug"]}]')}`,
    );

    expect([filters, result]).toEqual([
      [[{ field: "kind", values: ["bug"] }]],
      { status: 200, body: { ids: [ID] } },
    ]);
  });
});

describe("the saved filters", () => {
  const FILTER: WorkFilter = [{ field: "failed", is: true }];
  const PATH = `/api/saved-filters/${ID}`;
  const TAKEN = {
    ok: false,
    reason: "conflict",
    errors: [{ field: "name", code: "name_taken" }],
  } as const;
  const BLANK = {
    ok: false,
    reason: "invalid",
    errors: [{ field: "name", code: "required" }],
  } as const;

  function setUp(answers: Partial<ApiUseCases["savedFilters"]> = {}) {
    const base = fakeUseCases();
    return fakeUseCases({ savedFilters: { ...base.savedFilters, ...answers } });
  }

  // 本文のない答えの状態。
  async function statusOf(useCases: ApiUseCases, init: Init): Promise<number> {
    const response = await createApi(useCases).request(PATH, {
      ...init,
      headers: { ...HOST, ...init.headers },
    });
    return response.status;
  }

  test("lists the names with their conditions", async () => {
    const saved = { id: ID, name: "失敗", filter: FILTER };

    expect(
      await send(setUp({ list: () => [saved] }), "/api/saved-filters"),
    ).toEqual({ status: 200, body: { filters: [saved] } });
  });

  test("saves a name with its conditions", async () => {
    const inputs: unknown[] = [];
    const useCases = setUp({
      add: (input) => {
        inputs.push(input);
        return { ok: true, id: ID };
      },
    });

    const result = await send(
      useCases,
      "/api/saved-filters",
      post(JSON.stringify({ name: "失敗", filter: FILTER })),
    );

    expect([inputs, result]).toEqual([
      [{ name: "失敗", filter: FILTER }],
      { status: 201, body: { id: ID } },
    ]);
  });

  test.each([
    ["the name of another filter", TAKEN, 409],
    ["a blank name", BLANK, 400],
  ] as const)("does not save %s", async (_name, answer, status) => {
    const result = await send(
      setUp({ add: () => answer }),
      "/api/saved-filters",
      post(JSON.stringify({ name: "失敗", filter: FILTER })),
    );

    expect(result).toEqual({ status, body: { errors: answer.errors } });
  });

  test("changes only what was sent", async () => {
    const changes: unknown[] = [];
    const useCases = setUp({
      update: (id, change) => {
        changes.push([id, change]);
        return { ok: true };
      },
    });

    const status = await statusOf(
      useCases,
      patch(JSON.stringify({ name: "失敗" })),
    );

    expect([changes, status]).toEqual([[[ID, { name: "失敗" }]], 204]);
  });

  test.each([
    ["the name of another filter", TAKEN, 409],
    ["a blank name", BLANK, 400],
  ] as const)("does not change to %s", async (_name, answer, status) => {
    const result = await send(
      setUp({ update: () => answer }),
      PATH,
      patch(JSON.stringify({ name: "失敗" })),
    );

    expect(result).toEqual({ status, body: { errors: answer.errors } });
  });

  test("refuses a change that changes nothing", async () => {
    const result = await send(setUp(), PATH, patch(JSON.stringify({})));

    expect(result.status).toBe(400);
  });

  test("tells that the filter to change is gone", async () => {
    const useCases = setUp({
      update: () => ({ ok: false, reason: "not_found", errors: [] }),
    });

    const result = await send(
      useCases,
      PATH,
      patch(JSON.stringify({ filter: [] })),
    );

    expect(result.status).toBe(404);
  });

  test.each([
    [true, 204],
    [false, 404],
  ])("removes a filter (%p)", async (removed, status) => {
    expect(await statusOf(setUp({ remove: () => removed }), remove())).toBe(
      status,
    );
  });
});

describe("GET /api/work-items/done", () => {
  // 受けた問い合わせを記録し、1件の終わったタスクを返す。
  function setUp() {
    const queries: Parameters<ApiUseCases["listFinishedWorkItems"]>[0][] = [];
    const useCases = fakeUseCases({
      listFinishedWorkItems: (query) => {
        queries.push(query);
        return {
          items: [
            {
              id: ID,
              source: "mcp",
              number: 12,
              title: "Add a work item",
              kind: "feature",
              status: "done",
              position: 0,
              createdAt: CREATED_AT,
              effectiveProductId: null,
              finishedAt: FINISHED_AT,
              repository: null,
              run: null,
              startBlocker: null,
              changeRequestQueued: false,
              pullRequestConflicting: false,
              pullRequestCiFailed: false,
              issueChanged: false,
              postMergeProblem: null,
              childrenProgress: null,
              splitParent: false,
              inputState: null,
              findingFixWait: null,
              continuationWait: null,
              findingFixOrigin: null,
              blockedBy: [],
              factoryWait: null,
              cautioned: false,
              stopResume: "none",
            },
          ],
          hasMore: true,
        };
      },
    });
    return { useCases, queries };
  }

  test("returns the finished items and whether more follow", async () => {
    const { useCases } = setUp();

    const result = await send(useCases, "/api/work-items/done");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            number: 12,
            kind: "feature",
            title: "Add a work item",
            source: "mcp",
            status: "done",
            productId: null,
            createdAt: "2026-12-01T09:00:00.123Z",
            finishedAt: "2026-12-04T09:40:00.000Z",
            run: null,
            startBlocker: null,
            startAfter: null,
            changeRequestQueued: false,
            pullRequestConflicting: false,
            pullRequestCiFailed: false,
            issueChanged: false,
            postMergeProblem: null,
            childrenProgress: null,
            splitParent: false,
            inputState: null,
            findingFixWait: null,
            continuationWait: null,
            findingFixOrigin: null,
            blockedBy: [],
            factoryWait: null,
            cautioned: false,
          },
        ],
        hasMore: true,
      },
    });
  });

  test("reads 50 items of every product by default", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, "/api/work-items/done");

    expect(queries).toEqual([{ limit: 50, productId: undefined }]);
  });

  test("passes the limit and the product", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, `/api/work-items/done?limit=100&productId=${ANCHOR}`);

    expect(queries).toEqual([{ limit: 100, productId: ANCHOR }]);
  });

  test("passes the search words", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, "/api/work-items/done?search=csv%20export&limit=8");

    expect(queries).toEqual([
      { limit: 8, productId: undefined, search: "csv export" },
    ]);
  });

  test("accepts a search of the maximum length", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, `/api/work-items/done?search=${"a".repeat(200)}`);

    expect(queries).toHaveLength(1);
  });

  test.each([
    ["zero", "limit=0", "limit"],
    ["search over the maximum", `search=${"a".repeat(201)}`, "search"],
    ["negative", "limit=-1", "limit"],
    ["fraction", "limit=1.5", "limit"],
    ["not a number", "limit=many", "limit"],
    ["over the maximum", "limit=1001", "limit"],
    ["product not an id", "productId=store", "productId"],
  ])("rejects a malformed query (%s)", async (_case, query, field) => {
    const { useCases } = setUp();

    const result = await send(useCases, `/api/work-items/done?${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });

  test("accepts the maximum limit", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, "/api/work-items/done?limit=1000");

    expect(queries).toEqual([{ limit: 1000, productId: undefined }]);
  });
});

describe("GET /api/work-items/:id", () => {
  test("returns the whole item", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "mcp",
        number: 12,
        title: "Add a work item",
        kind: "bug",
        description: "Line 1\nLine 2",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: "no_product",
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: true,
        patternJudgementPending: false,
        pattern: "design_first",
        patternChosenBy: "factory",
        patternReason: "The done condition is unclear.",
        patternHardToUndo: true,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [
          {
            headSha: "abc",
            state: "gave_up",
            cause: "unrelated",
            reason: "repair_unsupported",
            rerun: { jobIds: [11], at: CREATED_AT, problem: null },
          },
          {
            headSha: "def",
            state: "recovered",
            cause: null,
            reason: null,
            rerun: { jobIds: [12], at: CREATED_AT, problem: "rerun_refused" },
          },
        ],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
        status: "todo",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toEqual({
      status: 200,
      body: {
        id: ID,
        number: 12,
        kind: "bug",
        title: "Add a work item",
        description: "Line 1\nLine 2",
        source: "mcp",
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
        canceledMidRun: true,
        patternJudgementPending: false,
        pattern: "design_first",
        patternChosenBy: "factory",
        patternReason: "The done condition is unclear.",
        patternHardToUndo: true,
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
        pullRequestConflicting: false,
        ciRepairs: [
          {
            headSha: "abc",
            state: "gave_up",
            cause: "unrelated",
            reason: "repair_unsupported",
            rerun: true,
          },
          {
            headSha: "def",
            state: "recovered",
            cause: null,
            reason: null,
            rerun: false,
          },
        ],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
        createdAt: "2026-12-01T09:00:00.123Z",
        updatedAt: "2026-12-01T10:30:00.456Z",
      },
    });
  });

  // Issue から足したタスクの詳細。`changes` は、足した後の変化。
  function itemOfIssue(
    id: string,
    changes: {
      bodyEditedAt: Date | null;
      newComments: number;
      latestAt: Date;
    } | null,
  ) {
    return {
      id,
      source: "github_issue",
      number: 12,
      title: "Add search",
      kind: "feature",
      description: "",
      productId: null,
      effectiveProductId: null,
      repository: null,
      effectiveRepository: null,
      startBlocker: "no_product",
      configIssues: null,
      extensionIssues: null,
      canceledMidRun: false,
      patternJudgementPending: false,
      commentIntake: null,
      commentIntakeResumesAtMs: null,
      confirmRunId: null,
      splitParent: false,
      split: null,
      parent: null,
      siblingBlocks: null,
      children: [],
      childrenProgress: null,
      pullRequestConflicting: false,
      ciRepairs: [],
      openPointCount: 0,
      cancelReason: null,
      rereviewPending: null,
      relabelKept: false,
      findingFixWait: null,
      continuationWait: null,
      factoryWait: null,
      pullRequestWait: null,
      runningFix: null,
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
      issue: {
        repository: "acme/blog",
        number: 7,
        url: "https://github.com/acme/blog/issues/7",
        changes,
      },
      pullRequest: null,
      inputRequest: null,
      changeRequest: null,
      status: "todo",
      position: 4,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    } satisfies WorkItemDetail;
  }

  test("tells that the item was split from a design", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        ...itemOfIssue(id, null),
        source: "ui",
        issue: null,
        splitChild: true,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({ splitChild: true });
  });

  test("returns the Issue that the item came from", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) =>
        itemOfIssue(id, {
          bodyEditedAt: new Date("2026-12-10T09:00:00.000Z"),
          newComments: 2,
          latestAt: new Date("2026-12-10T10:00:00.000Z"),
        }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({
      source: "github_issue",
      issue: {
        repository: "acme/blog",
        number: 7,
        url: "https://github.com/acme/blog/issues/7",
        changes: {
          bodyEditedAt: "2026-12-10T09:00:00.000Z",
          newComments: 2,
          latestAt: "2026-12-10T10:00:00.000Z",
        },
      },
    });
  });

  test("returns no change of the Issue when the body was not edited", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) =>
        itemOfIssue(id, {
          bodyEditedAt: null,
          newComments: 1,
          latestAt: new Date("2026-12-10T10:00:00.000Z"),
        }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({
      issue: { changes: { bodyEditedAt: null, newComments: 1 } },
    });
  });

  test("returns the pull request that the review item came from", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "github_pull_request",
        number: 12,
        title: "acme/blog#31 のレビュー",
        kind: "review",
        description: "",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: "no_product",
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: {
          repository: "acme/blog",
          number: 31,
          url: "https://github.com/acme/blog/pull/31",
        },
        inputRequest: null,
        changeRequest: null,
        status: "todo",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({
      source: "github_pull_request",
      pullRequest: {
        repository: "acme/blog",
        number: 31,
        url: "https://github.com/acme/blog/pull/31",
      },
    });
  });

  test("returns why the factory canceled the item", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "github_issue",
        number: 12,
        title: "Add search",
        kind: "feature",
        description: "",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        issue: null,
        pullRequest: null,
        cancelReason: "issue_closed",
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        inputRequest: null,
        changeRequest: null,
        status: "canceled",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({ cancelReason: "issue_closed" });
  });

  test.each([
    {
      name: "the review of the pull request that the item made",
      overrides: {
        review: {
          id: "id-9",
          number: 9,
          status: "reported" as const,
          findingCount: 3,
          rereviewPending: false,
          findingFixWait: null,
        },
      },
      expected: {
        review: {
          id: "id-9",
          number: 9,
          status: "reported",
          findingCount: 3,
          rereviewPending: false,
          findingFixWait: null,
        },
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
      },
    },
    {
      name: "the item that made the pull request that the review item reviews",
      overrides: { originItem: { id: "id-2", number: 2, title: "Add search" } },
      expected: {
        review: null,
        originItem: { id: "id-2", number: 2, title: "Add search" },
      },
    },
    {
      name: "the wait of a review for the fix of its findings",
      overrides: { findingFixWait: "fix_running" as const },
      expected: { findingFixWait: "fix_running" },
    },
    {
      name: "the wait of a pull request for its review",
      overrides: {
        factoryWait: { reason: "reviewing" as const, reviewNumber: 9 },
      },
      expected: {
        factoryWait: { reason: "reviewing", reviewNumber: 9 },
      },
    },
  ])("returns $name", async ({ overrides, expected }) => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 12,
        title: "Add search",
        kind: "feature",
        description: "",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        issue: null,
        pullRequest: null,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        inputRequest: null,
        changeRequest: null,
        status: "in_review",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        ...overrides,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject(expected);
  });

  test.each([
    {
      name: "the item that caused a bug",
      overrides: {
        kind: "bug" as const,
        cause: {
          id: "id-5",
          number: 5,
          title: "Search",
          status: "done" as const,
        },
      },
      expected: {
        cause: { id: "id-5", number: 5, title: "Search", status: "done" },
        defects: [],
      },
    },
    {
      name: "the state of the CI after the merge of the pull request",
      overrides: { postMerge: "failed" as const },
      expected: { postMerge: "failed" },
    },
    {
      name: "the bugs that were found in an item",
      overrides: {
        defects: [
          { id: "id-7", number: 7, title: "Empty", status: "todo" as const },
          { id: "id-8", number: 8, title: "Slow", status: "done" as const },
        ],
      },
      expected: {
        cause: null,
        defects: [
          { id: "id-7", number: 7, title: "Empty", status: "todo" },
          { id: "id-8", number: 8, title: "Slow", status: "done" },
        ],
      },
    },
  ])("returns $name", async ({ overrides, expected }) => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 12,
        title: "Add search",
        kind: "feature",
        description: "",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        issue: null,
        pullRequest: null,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        inputRequest: null,
        changeRequest: null,
        status: "done",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        ...overrides,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject(expected);
  });

  test("returns the re-review that a waiting review item waits for", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "github_pull_request",
        number: 12,
        title: "Add search",
        kind: "feature",
        description: "",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        issue: null,
        pullRequest: null,
        cancelReason: null,
        rereviewPending: "reply",
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        inputRequest: null,
        changeRequest: null,
        status: "todo",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({ rereviewPending: "reply" });
  });

  test("returns the run to confirm of a reported investigation", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 12,
        title: "Why is it slow?",
        kind: "investigation",
        description: "",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: "run-9",
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
        status: "reported",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result.body).toMatchObject({ confirmRunId: "run-9" });
  });

  test("returns the time to resume the receipt of comments as an ISO time", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "in_review",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: "active",
        commentIntakeResumesAtMs: UPDATED_AT.getTime(),
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      body: { commentIntakeResumesAt: "2026-12-01T10:30:00.456Z" },
    });
  });

  test("tells that the pull request of the item conflicts", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "in_review",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: true,
        ciRepairs: [],
        openPointCount: 0,
        issue: null,
        pullRequest: null,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        changeRequest: null,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({ body: { pullRequestConflicting: true } });
  });

  test("returns the effective product, not the raw one", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ID,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({ status: 200, body: { productId: null } });
  });

  test("returns the repository to use, not the chosen one", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ANCHOR,
        effectiveProductId: ANCHOR,
        repository: "acme/gone",
        effectiveRepository: "acme/web",
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      status: 200,
      body: { repository: "acme/web" },
    });
  });

  test("returns where the repository config is malformed", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ANCHOR,
        effectiveProductId: ANCHOR,
        repository: null,
        effectiveRepository: "acme/web",
        startBlocker: "invalid_config",
        configIssues: {
          items: [
            { kind: "json" },
            { kind: "shape", path: "checks", problem: "empty" },
          ],
          omitted: 2,
        },
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      status: 200,
      body: {
        configIssues: {
          items: [
            { kind: "json" },
            { kind: "shape", path: "checks", problem: "empty" },
          ],
          omitted: 2,
        },
      },
    });
  });

  test("returns where the extension repository is wrong on the detail of an item it blocks", async () => {
    const extensionIssues = {
      items: [{ file: "mcp.json", problem: "not_json" }],
      omitted: 1,
    } as const;
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ANCHOR,
        effectiveProductId: ANCHOR,
        repository: null,
        effectiveRepository: "acme/web",
        startBlocker: "extension_invalid",
        configIssues: null,
        extensionIssues,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: null,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      status: 200,
      body: { startBlocker: "extension_invalid", extensionIssues },
    });
  });

  test.each([
    ["unknown id", ID],
    ["id that is not a UUID", "not-a-uuid"],
  ])("returns 404 (%s)", async (_case, id) => {
    const result = await send(fakeUseCases(), `/api/work-items/${id}`);

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not look up an id that is not a UUID", async () => {
    const requested: string[] = [];
    const useCases = fakeUseCases({
      getWorkItem: (id) => {
        requested.push(id);
        return undefined;
      },
    });

    await send(useCases, "/api/work-items/not-a-uuid");

    expect(requested).toEqual([]);
  });
});

describe("POST /api/work-items", () => {
  test("returns 201 and the id", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({ status: 201, body: { id: ID } });
  });

  test("passes the body to the use case with an empty description by default", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });
    const { description: _description, ...withoutDescription } = VALID_BODY;

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify(withoutDescription)),
    );

    expect(received).toEqual([
      { ...VALID_BODY, description: "", productId: null, repository: null },
    ]);
  });

  test("passes the pattern that the body chooses", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, pattern: "design_first" })),
    );

    expect(received.map((input) => input.pattern)).toEqual(["design_first"]);
  });

  test("passes no pattern when the body has none", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(useCases, "/api/work-items", post(JSON.stringify(VALID_BODY)));

    expect(received.map((input) => input.pattern)).toEqual([undefined]);
  });

  test("passes the proposal that the body links the item to", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, auditProposal: 3 })),
    );

    expect(received.map((input) => input.auditProposal)).toEqual([3]);
  });

  test("passes no proposal when the body has none", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(useCases, "/api/work-items", post(JSON.stringify(VALID_BODY)));

    expect(received.map((input) => input.auditProposal)).toEqual([undefined]);
  });

  test.each([
    ["text", "3"],
    ["a decimal", 1.5],
    ["zero", 0],
    ["a negative number", -1],
  ])("rejects %s as the proposal", async (_case, auditProposal) => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, auditProposal })),
    );

    expect(result.status).toBe(400);
  });

  test("returns the errors of a proposal that does not exist", async () => {
    const useCases = fakeUseCases({
      addWorkItem: () => ({
        ok: false,
        errors: [{ field: "auditProposal", code: "invalid_value" }],
      }),
    });

    const result = await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, auditProposal: 9 })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "auditProposal", code: "invalid_value" }] },
    });
  });

  test("rejects a pattern that is not text", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, pattern: 1 })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "pattern", code: "invalid_type" }] },
    });
  });

  test("adds the item as one from the screen", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(useCases, "/api/work-items", post(JSON.stringify(VALID_BODY)));

    expect(entries).toEqual([{ source: "ui" }]);
  });

  test("adds the item as one from the CLI when the body says so", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, source: "cli" })),
    );

    expect(entries).toEqual([{ source: "cli" }]);
  });

  test("adds the item on hold when the body asks for it", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, hold: true })),
    );

    expect(entries).toEqual([{ source: "ui", status: "on_hold" }]);
  });

  test("does not pass the hold flag to the use case as input", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, source: "cli", hold: true })),
    );

    expect(received).toEqual([
      { ...VALID_BODY, productId: null, repository: null },
    ]);
  });

  test("ignores the status sent in the body", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, status: "on_hold" })),
    );

    expect(entries).toEqual([{ source: "ui" }]);
  });

  test.each([
    ["the MCP entry", "mcp"],
    ["the screen", "ui"],
    ["an unknown entry", "api"],
  ])(
    "returns 400 when the body names %s as the source",
    async (_case, source) => {
      const result = await send(
        fakeUseCases(),
        "/api/work-items",
        post(JSON.stringify({ ...VALID_BODY, source })),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "source", code: "invalid_type" }] },
      });
    },
  );

  test("returns 400 when hold is not a boolean", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, hold: "yes" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "hold", code: "invalid_type" }] },
    });
  });

  test("passes the sent repository to the use case", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(
        JSON.stringify({
          ...VALID_BODY,
          productId: ANCHOR,
          repository: "acme/web",
        }),
      ),
    );

    expect(received.map((input) => input.repository)).toEqual(["acme/web"]);
  });

  test("passes the sent product to the use case", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, productId: ANCHOR })),
    );

    expect(received.map((input) => input.productId)).toEqual([ANCHOR]);
  });

  test("returns 400 for a product that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, productId: "product-a" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "productId", code: "invalid_type" }] },
    });
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      addWorkItem: () => ({
        ok: false,
        errors: [
          { field: "title", code: "too_long", max: 200 },
          { field: "kind", code: "invalid_value" },
        ],
      }),
    });

    const result = await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        errors: [
          { field: "title", code: "too_long", max: 200 },
          { field: "kind", code: "invalid_value" },
        ],
      },
    });
  });

  test.each([
    ["title is a number", { ...VALID_BODY, title: 1 }, ["title"]],
    ["body is an array", [], [""]],
    ["body is null", null, [""]],
    [
      "description is a number",
      { ...VALID_BODY, description: 1 },
      ["description"],
    ],
    [
      "repository is a number",
      { ...VALID_BODY, repository: 1 },
      ["repository"],
    ],
  ])(
    "returns 400 for a body of the wrong shape (%s)",
    async (_case, body, fields) => {
      const result = await send(
        fakeUseCases(),
        "/api/work-items",
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: {
          errors: fields.map((field) => ({ field, code: "invalid_type" })),
        },
      });
    },
  );

  test("returns 400 for a body that is not JSON", async () => {
    const result = await send(fakeUseCases(), "/api/work-items", post("{"));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });
});

describe("POST /api/work-items/readiness", () => {
  type CheckInput = Parameters<ApiUseCases["checkWorkItemReadiness"]>[0];

  const READINESS_PATH = "/api/work-items/readiness";

  test("returns 200 with the items and the state of the agent", async () => {
    const useCases = fakeUseCases({
      checkWorkItemReadiness: async () => ({
        ok: true,
        value: {
          items: [
            { kind: "product", blocker: "no_product" },
            { kind: "description", text: "完了の条件を書いてください" },
          ],
          agent: "judged",
        },
      }),
    });

    const result = await send(
      useCases,
      READINESS_PATH,
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          { kind: "product", blocker: "no_product" },
          { kind: "description", text: "完了の条件を書いてください" },
        ],
        agent: "judged",
        ready: false,
      },
    });
  });

  test("says that the item is ready when nothing is missing and the agent judged", async () => {
    const result = await send(
      fakeUseCases(),
      READINESS_PATH,
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result.body).toEqual({ items: [], agent: "judged", ready: true });
  });

  describe("the idle timeout", () => {
    // 呼んだ順を残す。確かめを呼ぶ前に外していることも、ここで確かめる。
    function ordered() {
      const events: string[] = [];
      const lifted: Request[] = [];
      const api = createApi(
        fakeUseCases({
          checkWorkItemReadiness: async () => {
            events.push("check");
            return { ok: true, value: { items: [], agent: "judged" } };
          },
        }),
        {
          liftIdleTimeout: (request) => {
            events.push("lift");
            lifted.push(request);
          },
        },
      );
      return { api, events, lifted };
    }

    const send = (
      api: ReturnType<typeof createApi>,
      init: Init,
      path = READINESS_PATH,
    ) =>
      api.request(path, {
        ...init,
        headers: { ...HOST, ...init.headers },
      });

    test("is lifted once the body was read and is valid", async () => {
      const { api, lifted } = ordered();

      await send(api, post(JSON.stringify(VALID_BODY)));

      expect(lifted).toHaveLength(1);
    });

    test("is lifted before the check starts", async () => {
      const { api, events } = ordered();

      await send(api, post(JSON.stringify(VALID_BODY)));

      expect(events).toEqual(["lift", "check"]);
    });

    test("is not lifted for a body that is not valid", async () => {
      const { api, lifted } = ordered();

      await send(api, post(JSON.stringify({ ...VALID_BODY, title: 1 })));

      expect(lifted).toHaveLength(0);
    });

    test("is not lifted for a body that is not JSON", async () => {
      const { api, lifted } = ordered();

      await send(api, post("not json"));

      expect(lifted).toHaveLength(0);
    });

    test("is not lifted for a request that the guard refuses", async () => {
      const { api, lifted } = ordered();

      await api.request(READINESS_PATH, {
        ...post(JSON.stringify(VALID_BODY)),
        headers: { Host: "evil.example", "Content-Type": "application/json" },
      });

      expect(lifted).toHaveLength(0);
    });

    test("is not lifted for another route", async () => {
      const { api, lifted } = ordered();

      await send(api, post(JSON.stringify(VALID_BODY)), "/api/work-items");

      expect(lifted).toHaveLength(0);
    });

    test("is optional", async () => {
      const response = await send(
        createApi(fakeUseCases()),
        post(JSON.stringify(VALID_BODY)),
      );

      expect(response.status).toBe(200);
    });
  });

  test("passes the body to the use case with the defaults of adding", async () => {
    const received: CheckInput[] = [];
    const useCases = fakeUseCases({
      checkWorkItemReadiness: async (input) => {
        received.push(input);
        return { ok: true, value: { items: [], agent: "judged" } };
      },
    });
    const { description: _description, ...withoutDescription } = VALID_BODY;

    await send(
      useCases,
      READINESS_PATH,
      post(JSON.stringify(withoutDescription)),
    );

    expect(received).toEqual([
      { ...VALID_BODY, description: "", productId: null, repository: null },
    ]);
  });

  test("hands the abort signal of the request to the use case", async () => {
    const signals: AbortSignal[] = [];
    const useCases = fakeUseCases({
      checkWorkItemReadiness: async (_input, signal) => {
        signals.push(signal);
        return { ok: true, value: { items: [], agent: "judged" } };
      },
    });
    const controller = new AbortController();

    await send(useCases, READINESS_PATH, {
      ...post(JSON.stringify(VALID_BODY)),
      signal: controller.signal,
    });
    controller.abort();

    expect(signals[0]?.aborted).toBe(true);
  });

  test("returns the field errors with 400", async () => {
    const useCases = fakeUseCases({
      checkWorkItemReadiness: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "title", code: "required" }],
      }),
    });

    const result = await send(
      useCases,
      READINESS_PATH,
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "title", code: "required" }] },
    });
  });

  test("returns 409 with the reason while another check runs", async () => {
    const useCases = fakeUseCases({
      checkWorkItemReadiness: async () => ({
        ok: false,
        reason: "readiness_in_progress",
      }),
    });

    const result = await send(
      useCases,
      READINESS_PATH,
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "readiness_in_progress" },
    });
  });

  test("returns 400 for a body that is not valid JSON", async () => {
    const result = await send(fakeUseCases(), READINESS_PATH, post("not json"));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });

  test("returns 400 when the title is not a string", async () => {
    const result = await send(
      fakeUseCases(),
      READINESS_PATH,
      post(JSON.stringify({ ...VALID_BODY, title: 1 })),
    );

    expect(result.status).toBe(400);
  });

  test("does not take a work item by this path", async () => {
    const created: unknown[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        created.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(useCases, READINESS_PATH, post(JSON.stringify(VALID_BODY)));

    expect(created).toEqual([]);
  });
});

describe("PATCH /api/work-items/:id", () => {
  test("returns 204 after a change", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "New" })),
    );

    expect(status).toBe(204);
  });

  test.each([
    ["a pattern", "design_first"],
    ["the default of the kind", null],
  ])("passes a body with only the pattern (%s)", async (_case, pattern) => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ pattern })),
    );

    expect(calls).toEqual([[ID, { pattern }]]);
  });

  test("passes a body with only the return of the pattern to the factory", async () => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ returnPatternToFactory: true })),
    );

    expect(calls).toEqual([[ID, { returnPatternToFactory: true }]]);
  });

  test("rejects a return of the pattern that is not true", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ returnPatternToFactory: false })),
    );

    expect(result.status).toBe(400);
  });

  test("returns the error of a return of the pattern that is refused", async () => {
    const useCases = fakeUseCases({
      updateWorkItem: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "returnPatternToFactory", code: "invalid_value" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ returnPatternToFactory: true })),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        errors: [{ field: "returnPatternToFactory", code: "invalid_value" }],
      },
    });
  });

  test("returns the error of a pattern that is locked", async () => {
    const useCases = fakeUseCases({
      updateWorkItem: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "pattern", code: "locked" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ pattern: "design_first" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "pattern", code: "locked" }] },
    });
  });

  test.each([
    ["product", ANCHOR],
    ["undecided", null],
  ])("passes a body with only the product (%s)", async (_case, productId) => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ productId })),
    );

    expect(calls).toEqual([[ID, { productId }]]);
  });

  test.each([
    ["repository", "acme/web"],
    ["no repository", null],
  ])(
    "passes a body with only the repository (%s)",
    async (_case, repository) => {
      const calls: UpdateCall[] = [];
      const useCases = fakeUseCases({
        updateWorkItem: (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });

      await statusOf(
        useCases,
        `/api/work-items/${ID}`,
        patch(JSON.stringify({ repository })),
      );

      expect(calls).toEqual([[ID, { repository }]]);
    },
  );

  test("passes the id and only the sent fields to the use case", async () => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ kind: "bug", extra: 1 })),
    );

    expect(calls).toEqual([[ID, { kind: "bug" }]]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      updateWorkItem: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "title", code: "required" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "title", code: "required" }] },
    });
  });

  test.each([
    ["no fields", "{}", [{ field: "", code: "invalid_type" }]],
    ["wrong type", '{"title":1}', [{ field: "title", code: "invalid_type" }]],
    ["not JSON", "{", [{ field: "", code: "invalid_type" }]],
  ])("returns 400 for a malformed body (%s)", async (_case, body, errors) => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(body),
    );

    expect(result).toEqual({ status: 400, body: { errors } });
  });

  test("returns 404 when the item is missing", async () => {
    const useCases = fakeUseCases({
      updateWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "New" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for an id that is not a UUID before reading the body", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid",
      patch("{"),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await send(
      useCases,
      "/api/work-items/not-a-uuid",
      patch(JSON.stringify({ title: "New" })),
    );

    expect(calls).toEqual([]);
  });

  test("rejects a body that is not JSON by its content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "New" }), "text/plain"),
    );

    expect(status).toBe(415);
  });
});

describe("DELETE /api/work-items/:id", () => {
  test("returns 204 after deleting", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      remove(),
    );

    expect(status).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      deleteWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}`, remove());

    expect(ids).toEqual([ID]);
  });

  test("returns 404 when the item is missing", async () => {
    const useCases = fakeUseCases({
      deleteWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`, remove());

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      deleteWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await send(useCases, "/api/work-items/not-a-uuid", remove());

    expect(ids).toEqual([]);
  });

  test("rejects a delete from another site", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      remove({ Origin: "http://example.com" }),
    );

    expect(result).toEqual({ status: 403, body: { error: "Forbidden" } });
  });
});

describe("POST /api/work-items/:id/restore", () => {
  test("returns 204 after restoring", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/restore`,
      restore(),
    );

    expect(status).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      restoreWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}/restore`, restore());

    expect(ids).toEqual([ID]);
  });

  test("returns 404 when the item is gone", async () => {
    const useCases = fakeUseCases({
      restoreWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}/restore`,
      restore(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      restoreWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await send(useCases, "/api/work-items/not-a-uuid/restore", restore());

    expect(ids).toEqual([]);
  });

  test("rejects a restore without a JSON content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/restore`,
      restore("{}", "text/plain"),
    );

    expect(status).toBe(415);
  });

  test("returns 400 for a body that is not an object", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}/restore`,
      restore("1"),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });
});

describe("POST /api/work-items/:id/move", () => {
  const path = `/api/work-items/${ID}/move`;

  test("returns 204 after moving", async () => {
    const status = await statusOf(
      fakeUseCases(),
      path,
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(status).toBe(204);
  });

  test.each([[ANCHOR], [null]])(
    "passes the id and the anchor %p to the use case",
    async (afterId) => {
      const calls: [string, string | null][] = [];
      const useCases = fakeUseCases({
        moveWorkItem: (id, anchor) => {
          calls.push([id, anchor]);
          return { ok: true };
        },
      });

      await statusOf(useCases, path, move(JSON.stringify({ afterId })));

      expect(calls).toEqual([[ID, afterId]]);
    },
  );

  test("returns 404 when the item is gone", async () => {
    const useCases = fakeUseCases({
      moveWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      path,
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 409 when the anchor is gone", async () => {
    const useCases = fakeUseCases({
      moveWorkItem: () => ({ ok: false, reason: "anchor_not_found" }),
    });

    const result = await send(
      useCases,
      path,
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(result).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "anchor_not_found" },
    });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      moveWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await send(
      useCases,
      "/api/work-items/not-a-uuid/move",
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(ids).toEqual([]);
  });

  test("returns 404 for an id that is not a UUID before reading the body", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid/move",
      move("1"),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("rejects a move without a JSON content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      path,
      move(JSON.stringify({ afterId: ANCHOR }), "text/plain"),
    );

    expect(status).toBe(415);
  });

  test.each([
    ["a body that is not an object", "1", ""],
    ["a body without afterId", "{}", "afterId"],
    [
      "an afterId that is not a UUID",
      JSON.stringify({ afterId: "not-a-uuid" }),
      "afterId",
    ],
    [
      "an afterId that is the item itself",
      JSON.stringify({ afterId: ID }),
      "afterId",
    ],
  ])("returns 400 for %s", async (_name, body, field) => {
    const result = await send(fakeUseCases(), path, move(body));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });
});

describe("GET /api/products", () => {
  test("returns the products in order", async () => {
    const useCases = fakeUseCases({
      listProducts: () => [
        { id: ID, name: "afktory", repositories: ["acme/api", "acme/web"] },
        { id: ANCHOR, name: "ブログ", repositories: [] },
      ],
    });

    const result = await send(useCases, "/api/products");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            name: "afktory",
            repositories: ["acme/api", "acme/web"],
          },
          { id: ANCHOR, name: "ブログ", repositories: [] },
        ],
      },
    });
  });
});

describe("GET /api/repository-setups", () => {
  test("returns what the add dialog needs per repository", async () => {
    const useCases = fakeUseCases({
      listRepositorySetups: () => [
        {
          productId: ID,
          repository: "acme/docs",
          config: "missing",
          setupInProgress: false,
          recording: false,
          docker: false,
        },
        {
          productId: ID,
          repository: "acme/web",
          config: "unknown",
          setupInProgress: true,
          recording: true,
        },
      ],
    });

    const result = await send(useCases, "/api/repository-setups");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            productId: ID,
            repository: "acme/docs",
            config: "missing",
            setupInProgress: false,
            recording: false,
            docker: false,
          },
          {
            productId: ID,
            repository: "acme/web",
            config: "unknown",
            setupInProgress: true,
            recording: true,
          },
        ],
      },
    });
  });
});

describe("POST /api/products", () => {
  test("returns 201 and the id", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/products",
      post(JSON.stringify({ name: "ブログ" })),
    );

    expect(result).toEqual({ status: 201, body: { id: ID } });
  });

  test("passes the name to the use case", async () => {
    const received: { name: string }[] = [];
    const useCases = fakeUseCases({
      addProduct: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/products",
      post(JSON.stringify({ name: "ブログ", extra: 1 })),
    );

    expect(received).toEqual([{ name: "ブログ" }]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      addProduct: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "too_long", max: 100 }],
      }),
    });

    const result = await send(
      useCases,
      "/api/products",
      post(JSON.stringify({ name: "ブログ" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "name", code: "too_long", max: 100 }] },
    });
  });

  test("returns 409 for a name taken by an alive product", async () => {
    const useCases = fakeUseCases({
      addProduct: () => ({
        ok: false,
        reason: "conflict",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    });

    const result = await send(
      useCases,
      "/api/products",
      post(JSON.stringify({ name: "ブログ" })),
    );

    expect(result).toEqual({
      status: 409,
      body: { errors: [{ field: "name", code: "name_taken" }] },
    });
  });
});

// 時間だけを上書きし、金額は全体に従うプロダクトの上限。
const FOLLOWING_RUN_LIMITS = {
  product: { timeLimitMinutes: 30, budgetUsd: null },
  factory: { timeLimitMinutes: 60, budgetUsd: 10 },
};

describe("GET /api/products/:id", () => {
  test("returns the product with its repositories", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            configMissing: false,
            setupInProgress: false,
            blocker: {
              kind: "access",
              reason: "no_push",
              checkedAt: CREATED_AT,
            },
          },
        ],
        extension: null,
        issueLabel: {
          prefix: null,
          name: "afk-agent",
          factoryPrefix: "afk",
          shared: [],
        },
        runLimits: {
          product: { timeLimitMinutes: 30, budgetUsd: null },
          factory: { timeLimitMinutes: 60, budgetUsd: 10 },
        },
        workItemCount: 3,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result).toEqual({
      status: 200,
      body: {
        id: ID,
        name: "ブログ",
        createdAt: "2026-12-01T09:00:00.123Z",
        updatedAt: "2026-12-01T10:30:00.456Z",
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            configMissing: false,
            setupInProgress: false,
            blocker: {
              kind: "access",
              reason: "no_push",
              checkedAt: "2026-12-01T09:00:00.123Z",
            },
          },
        ],
        extension: null,
        issueLabel: {
          prefix: null,
          name: "afk-agent",
          factoryPrefix: "afk",
          suffix: "-agent",
          shared: [],
        },
        runLimits: {
          timeLimitMinutes: 30,
          budgetUsd: null,
          factory: { timeLimitMinutes: 60, budgetUsd: 10 },
        },
        workItemCount: 3,
      },
    });
  });

  test("returns the issue label of the product with the products that share it", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [],
        extension: null,
        issueLabel: {
          prefix: "blog",
          name: "blog-agent",
          factoryPrefix: "team",
          shared: [
            { id: "other", name: "日記", repositories: ["acme/blog-web"] },
          ],
        },
        runLimits: FOLLOWING_RUN_LIMITS,
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({
      issueLabel: {
        prefix: "blog",
        name: "blog-agent",
        factoryPrefix: "team",
        suffix: "-agent",
        shared: [
          { id: "other", name: "日記", repositories: ["acme/blog-web"] },
        ],
      },
    });
  });

  test("returns the extension repository of the product", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [],
        extension: {
          fullName: "acme/blog-kit",
          githubId: "R_kit",
          blocker: null,
        },
        issueLabel: {
          prefix: null,
          name: "afk-agent",
          factoryPrefix: "afk",
          shared: [],
        },
        runLimits: FOLLOWING_RUN_LIMITS,
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({
      extension: {
        fullName: "acme/blog-kit",
        githubId: "R_kit",
        blocker: null,
      },
    });
  });

  test("returns why the extension repository blocks the work items", async () => {
    const blocker = {
      kind: "invalid",
      issues: {
        items: [{ file: "mcp.json", problem: "not_json" }],
        omitted: 0,
      },
    } as const;
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [],
        extension: { fullName: "acme/blog-kit", githubId: "R_kit", blocker },
        issueLabel: {
          prefix: null,
          name: "afk-agent",
          factoryPrefix: "afk",
          shared: [],
        },
        runLimits: FOLLOWING_RUN_LIMITS,
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({ extension: { blocker } });
  });

  test("returns whether the config file of a repository is missing", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            configMissing: true,
            setupInProgress: false,
            blocker: null,
          },
        ],
        extension: null,
        issueLabel: {
          prefix: null,
          name: "afk-agent",
          factoryPrefix: "afk",
          shared: [],
        },
        runLimits: FOLLOWING_RUN_LIMITS,
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({
      repositories: [{ configMissing: true }],
    });
  });

  test("returns whether a setup item of a repository is unfinished", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            configMissing: true,
            setupInProgress: true,
            blocker: null,
          },
        ],
        extension: null,
        issueLabel: {
          prefix: null,
          name: "afk-agent",
          factoryPrefix: "afk",
          shared: [],
        },
        runLimits: FOLLOWING_RUN_LIMITS,
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({
      repositories: [{ setupInProgress: true }],
    });
  });

  test.each([
    ["unknown id", ID],
    ["id that is not a UUID", "not-a-uuid"],
  ])("returns 404 (%s)", async (_case, id) => {
    const result = await send(fakeUseCases(), `/api/products/${id}`);

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not look up an id that is not a UUID", async () => {
    const requested: string[] = [];
    const useCases = fakeUseCases({
      getProduct: (id) => {
        requested.push(id);
        return undefined;
      },
    });

    await send(useCases, "/api/products/not-a-uuid");

    expect(requested).toEqual([]);
  });
});

describe("PATCH /api/products/:id", () => {
  test("returns 204 after renaming", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(status).toBe(204);
  });

  test("passes the id and the name to the use case", async () => {
    const calls: Parameters<ApiUseCases["renameProduct"]>[] = [];
    const useCases = fakeUseCases({
      renameProduct: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(calls).toEqual([[ID, { name: "日記" }]]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      renameProduct: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "required" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "name", code: "required" }] },
    });
  });

  test("returns 409 for a name taken by another product", async () => {
    const useCases = fakeUseCases({
      renameProduct: () => ({
        ok: false,
        reason: "conflict",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(result).toEqual({
      status: 409,
      body: { errors: [{ field: "name", code: "name_taken" }] },
    });
  });

  test("returns 404 when the product is missing", async () => {
    const useCases = fakeUseCases({
      renameProduct: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("PUT /api/products/:id/issue-label", () => {
  function put(body: string): Init {
    return {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  test("returns 204 after setting the prefix", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/issue-label`,
      put(JSON.stringify({ prefix: "blog" })),
    );

    expect(status).toBe(204);
  });

  test.each([
    ["a prefix", { prefix: "blog" }],
    ["null", { prefix: null }],
    ["an empty string", { prefix: "" }],
  ])("passes the id and %s to the use case", async (_case, body) => {
    const calls: Parameters<ApiUseCases["setProductIssueLabel"]>[] = [];
    const useCases = fakeUseCases({
      setProductIssueLabel: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}/issue-label`,
      put(JSON.stringify(body)),
    );

    expect(calls).toEqual([[ID, body]]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      setProductIssueLabel: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "prefix", code: "too_long", max: 44 }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/issue-label`,
      put(JSON.stringify({ prefix: "a" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "prefix", code: "too_long", max: 44 }] },
    });
  });

  test.each([
    ["a number", { prefix: 3 }],
    ["a missing prefix", {}],
  ])("returns 400 for %s", async (_case, body) => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/issue-label`,
      put(JSON.stringify(body)),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "prefix", code: "invalid_type" }] },
    });
  });

  test("returns 404 when the product is missing", async () => {
    const useCases = fakeUseCases({
      setProductIssueLabel: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/issue-label`,
      put(JSON.stringify({ prefix: "blog" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("PUT /api/products/:id/run-limits", () => {
  function put(body: string): Init {
    return {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  test.each([
    ["both values", { timeLimitMinutes: 30, budgetUsd: 4.5 }],
    ["null to follow the factory", { budgetUsd: null }],
    ["a value of the wrong type", { timeLimitMinutes: "30" }],
  ])("passes the id and %s to the use case", async (_case, body) => {
    const calls: Parameters<ApiUseCases["setProductRunLimits"]>[] = [];
    const useCases = fakeUseCases({
      setProductRunLimits: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    const status = await statusOf(
      useCases,
      `/api/products/${ID}/run-limits`,
      put(JSON.stringify(body)),
    );

    expect([status, calls]).toEqual([204, [[ID, body]]]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const errors = [
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
    ] as const;
    const useCases = fakeUseCases({
      setProductRunLimits: () => ({ ok: false, reason: "invalid", errors }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/run-limits`,
      put(JSON.stringify({ timeLimitMinutes: 1 })),
    );

    expect(result).toEqual({ status: 400, body: { errors } });
  });

  test("returns 400 for a body without any field", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/run-limits`,
      put(JSON.stringify({})),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });

  test("returns 404 when the product is missing", async () => {
    const useCases = fakeUseCases({
      setProductRunLimits: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/run-limits`,
      put(JSON.stringify({ budgetUsd: 5 })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("DELETE /api/products/:id", () => {
  test("returns 204 after deleting", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}`,
      remove(),
    );

    expect(status).toBe(204);
  });

  test("returns 404 when the product is missing", async () => {
    const useCases = fakeUseCases({
      deleteProduct: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(useCases, `/api/products/${ID}`, remove());

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("POST /api/products/:id/restore", () => {
  test("returns 204 after restoring", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/restore`,
      restore(),
    );

    expect(status).toBe(204);
  });

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      restoreProduct: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/restore`,
      restore(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 409 when an alive product has the name", async () => {
    const useCases = fakeUseCases({
      restoreProduct: () => ({
        ok: false,
        reason: "conflict",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/restore`,
      restore(),
    );

    expect(result).toEqual({
      status: 409,
      body: { errors: [{ field: "name", code: "name_taken" }] },
    });
  });
});

describe("POST /api/products/:id/repositories", () => {
  test("returns 201 and the id", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_kgDOabc" })),
    );

    expect(result).toEqual({ status: 201, body: { id: REPOSITORY_ID } });
  });

  test("passes the product and the id to the use case", async () => {
    const calls: Parameters<ApiUseCases["addRepository"]>[] = [];
    const useCases = fakeUseCases({
      addRepository: async (...call) => {
        calls.push(call);
        return { ok: true, value: { id: REPOSITORY_ID } };
      },
    });

    await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_kgDOabc" })),
    );

    expect(calls).toEqual([[ID, { githubId: "R_kgDOabc" }]]);
  });

  test.each([
    ["missing id", {}],
    ["id with a space", { githubId: "R 1" }],
    ["old body", { repository: "acme/blog-web" }],
  ])(
    "returns 400 on the repository field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(
        fakeUseCases(),
        `/api/products/${ID}/repositories`,
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "repository", code: "invalid_type" }] },
      });
    },
  );

  test("returns 400 for a repository it may not use", async () => {
    const useCases = fakeUseCases({
      addRepository: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "repository", code: "no_push" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "repository", code: "no_push" }] },
    });
  });

  test("returns 503 when gh cannot be used", async () => {
    const useCases = fakeUseCases({
      addRepository: async () => ({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "repository", code: "gh_network" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({
      status: 503,
      body: { errors: [{ field: "repository", code: "gh_network" }] },
    });
  });

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      addRepository: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("DELETE /api/products/:id/repositories/:repositoryId", () => {
  test("returns 204 after removing", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(status).toBe(204);
  });

  test("passes the product and the repository to the use case", async () => {
    const calls: Parameters<ApiUseCases["removeRepository"]>[] = [];
    const useCases = fakeUseCases({
      removeRepository: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(calls).toEqual([[ID, REPOSITORY_ID, { confirmed: false }]]);
  });

  test("returns 404 when the repository is missing", async () => {
    const useCases = fakeUseCases({
      removeRepository: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for a repository id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/repositories/not-a-uuid`,
      remove(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("passes the confirmation in the body", async () => {
    const calls: Parameters<ApiUseCases["removeRepository"]>[] = [];
    const useCases = fakeUseCases({
      removeRepository: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true }),
      },
    );

    expect(calls).toEqual([[ID, REPOSITORY_ID, { confirmed: true }]]);
  });

  test("returns 409 with in_use when an item holds work on it", async () => {
    const useCases = fakeUseCases({
      removeRepository: () => ({ ok: false, reason: "in_use" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(result).toEqual({ status: 409, body: { code: "in_use" } });
  });

  test("returns 409 with the count when it needs a confirmation", async () => {
    const useCases = fakeUseCases({
      removeRepository: () => ({
        ok: false,
        reason: "confirm_required",
        workItemCount: 3,
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(result).toEqual({
      status: 409,
      body: { code: "confirm_required", workItemCount: 3 },
    });
  });

  test("returns 400 for a confirmation that is not a boolean", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: "yes" }),
      },
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "confirmed", code: "invalid_type" }] },
    });
  });
});

describe("POST /api/products/:id/repositories/restore", () => {
  test("returns 204 after registering it again", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/repositories/restore`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(status).toBe(204);
  });

  test.each([
    ["by id", { githubId: "R_1" }],
    ["by name for a row without an id", { fullName: "acme/blog-web" }],
  ])(
    "passes the product and the reference to the use case (%s)",
    async (_case, body) => {
      const calls: Parameters<ApiUseCases["restoreRepository"]>[] = [];
      const useCases = fakeUseCases({
        restoreRepository: async (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });

      await statusOf(
        useCases,
        `/api/products/${ID}/repositories/restore`,
        post(JSON.stringify(body)),
      );

      expect(calls).toEqual([[ID, body]]);
    },
  );

  test.each([
    ["name that is not owner/name", { fullName: "acme" }],
    ["name with a parent segment", { fullName: "acme/.." }],
    ["both id and name", { githubId: "R_1", fullName: "acme/blog-web" }],
  ])(
    "returns 400 on the repository field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(
        fakeUseCases(),
        `/api/products/${ID}/repositories/restore`,
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "repository", code: "invalid_type" }] },
      });
    },
  );

  test.each([
    ["invalid", "invalid", "archived", 400],
    ["unavailable", "unavailable", "gh_timeout", 503],
  ] as const)(
    "returns the errors of a refusal (%s)",
    async (_case, reason, code, status) => {
      const useCases = fakeUseCases({
        restoreRepository: async () => ({
          ok: false,
          reason,
          errors: [{ field: "repository", code }],
        }),
      });

      const result = await send(
        useCases,
        `/api/products/${ID}/repositories/restore`,
        post(JSON.stringify({ githubId: "R_1" })),
      );

      expect(result).toEqual({
        status,
        body: { errors: [{ field: "repository", code }] },
      });
    },
  );

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      restoreRepository: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/restore`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("/api/products/:id/scheduled-checks", () => {
  const PATH = `/api/products/${ID}/scheduled-checks`;
  const INPUT = {
    repositoryId: REPOSITORY_ID,
    name: "audit",
    command: "bun audit",
    enabled: true,
    schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 540 },
    passGhLogin: false,
  } as const;
  const put = (body: unknown): Init => ({
    ...post(JSON.stringify(body)),
    method: "PUT",
  });

  test("lists the registrations and what the user decided", async () => {
    const useCases = fakeUseCases({
      listScheduledChecks: () => [
        {
          repository: { id: REPOSITORY_ID, fullName: "acme/web" },
          name: "audit",
          state: "ready",
          registration: { name: "audit", run: "bun audit", prompt: "Fix it" },
          setting: {
            id: ID,
            repositoryId: REPOSITORY_ID,
            name: "audit",
            enabled: true,
            approvedCommand: "bun audit",
            schedule: { cadence: "daily", minuteOfDay: 0 },
            passGhLogin: false,
          },
          progress: {
            nextDueAt: null,
            activity: "running",
            last: null,
            block: "command_changed",
          },
          results: [],
        },
        {
          repository: { id: REPOSITORY_ID, fullName: "acme/web" },
          name: null,
          state: "config_invalid",
          registration: null,
          setting: null,
          progress: null,
          results: [],
        },
      ],
    });

    expect(await send(useCases, PATH)).toEqual({
      status: 200,
      body: {
        items: [
          {
            repository: { id: REPOSITORY_ID, fullName: "acme/web" },
            name: "audit",
            state: "ready",
            registration: { run: "bun audit", prompt: "Fix it" },
            setting: {
              id: ID,
              enabled: true,
              approvedCommand: "bun audit",
              schedule: { cadence: "daily", minuteOfDay: 0 },
              passGhLogin: false,
            },
            progress: {
              nextDueAt: null,
              activity: "running",
              last: null,
              block: "command_changed",
            },
            results: [],
          },
          {
            repository: { id: REPOSITORY_ID, fullName: "acme/web" },
            name: null,
            state: "config_invalid",
            registration: null,
            setting: null,
            progress: null,
            results: [],
          },
        ],
      },
    });
  });

  test("lists when a check ran last and when it runs next", async () => {
    const at = new Date("2026-12-23T09:00:00.000Z");
    const useCases = fakeUseCases({
      listScheduledChecks: () => [
        {
          repository: { id: REPOSITORY_ID, fullName: "acme/web" },
          name: "audit",
          state: "not_in_config",
          registration: null,
          setting: null,
          progress: {
            nextDueAt: at,
            activity: null,
            last: {
              finishedAt: at,
              outcome: "cannot_run",
              reason: "timed_out",
            },
            block: "cannot_run",
          },
          results: [
            {
              id: 2,
              finishedAt: at,
              outcome: "cannot_run",
              reason: "timed_out",
              workItem: null,
            },
            {
              id: 1,
              finishedAt: at,
              outcome: "item_added",
              reason: null,
              workItem: { id: ID, number: 7 },
            },
          ],
        },
      ],
    });

    expect(await send(useCases, PATH)).toMatchObject({
      body: {
        items: [
          {
            progress: {
              nextDueAt: at.toISOString(),
              activity: null,
              last: {
                finishedAt: at.toISOString(),
                outcome: "cannot_run",
                reason: "timed_out",
              },
            },
            results: [
              {
                id: 2,
                finishedAt: at.toISOString(),
                outcome: "cannot_run",
                reason: "timed_out",
                workItem: null,
              },
              {
                id: 1,
                finishedAt: at.toISOString(),
                outcome: "item_added",
                reason: null,
                workItem: { id: ID, number: 7 },
              },
            ],
          },
        ],
      },
    });
  });

  test("lists the checks of every product with the product of each", async () => {
    const useCases = fakeUseCases({
      listAllScheduledChecks: () => [
        {
          product: { id: ID, name: "Store" },
          repository: { id: REPOSITORY_ID, fullName: "acme/web" },
          name: null,
          state: "config_unread",
          registration: null,
          setting: null,
          progress: null,
          results: [],
        },
      ],
    });

    expect(await send(useCases, "/api/scheduled-checks")).toEqual({
      status: 200,
      body: {
        items: [
          {
            product: { id: ID, name: "Store" },
            repository: { id: REPOSITORY_ID, fullName: "acme/web" },
            name: null,
            state: "config_unread",
            registration: null,
            setting: null,
            progress: null,
            results: [],
          },
        ],
      },
    });
  });

  test("asks for a run without waiting for it", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      requestScheduledCheck: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    expect(await statusOf(useCases, `${PATH}/${ID}/run`, post("{}"))).toBe(204);
    expect(calls).toEqual([[ID, ID]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["not_scheduled", 409, { error: "Conflict", reason: "not_scheduled" }],
    [
      "previous_item_open",
      409,
      { error: "Conflict", reason: "previous_item_open" },
    ],
  ] as const)("answers a run refused by %s", async (reason, status, body) => {
    const useCases = fakeUseCases({
      requestScheduledCheck: () => ({ ok: false, reason }),
    });

    expect(await send(useCases, `${PATH}/${ID}/run`, post("{}"))).toEqual({
      status,
      body,
    });
  });

  test("returns 404 for the list of an unknown product", async () => {
    const useCases = fakeUseCases({ listScheduledChecks: () => undefined });

    expect((await send(useCases, PATH)).status).toBe(404);
  });

  test("returns 204 after reading the files again", async () => {
    expect(await statusOf(fakeUseCases(), `${PATH}/refresh`, post("{}"))).toBe(
      204,
    );
  });

  test.each([
    [{ ok: false, reason: "not_found" }, 404, { error: "Not Found" }],
    [
      { ok: false, reason: "unavailable", failure: "gh_timeout" },
      503,
      { code: "gh_timeout" },
    ],
  ] as const)(
    "answers a refresh that failed (%p)",
    async (result, status, body) => {
      const useCases = fakeUseCases({
        refreshScheduledChecks: async () => result,
      });

      expect(await send(useCases, `${PATH}/refresh`, post("{}"))).toEqual({
        status,
        body,
      });
    },
  );

  test("passes what the user decided to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      saveScheduledCheck: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    expect(await statusOf(useCases, PATH, put(INPUT))).toBe(204);
    expect(calls).toEqual([[ID, INPUT]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["command_changed", 409, { error: "Conflict", reason: "command_changed" }],
  ] as const)("answers a save refused by %s", async (reason, status, body) => {
    const useCases = fakeUseCases({
      saveScheduledCheck: async () => ({ ok: false, reason }),
    });

    expect(await send(useCases, PATH, put(INPUT))).toEqual({ status, body });
  });

  test("returns 503 with the kind when GitHub cannot be asked for a save", async () => {
    const useCases = fakeUseCases({
      saveScheduledCheck: async () => ({
        ok: false,
        reason: "unavailable",
        failure: "gh_timeout",
      }),
    });

    expect(await send(useCases, PATH, put(INPUT))).toEqual({
      status: 503,
      body: { code: "gh_timeout" },
    });
  });

  test("returns 400 with the errors of the schedule", async () => {
    const errors = [{ field: "weekday", code: "invalid_value" }] as const;
    const useCases = fakeUseCases({
      saveScheduledCheck: async () => ({
        ok: false,
        reason: "invalid",
        errors,
      }),
    });

    expect(await send(useCases, PATH, put(INPUT))).toEqual({
      status: 400,
      body: { errors: [...errors] },
    });
  });

  test("refuses a cadence that it does not know", async () => {
    const schedule = { cadence: "hourly", minuteOfDay: 0 };

    expect(
      (await send(fakeUseCases(), PATH, put({ ...INPUT, schedule }))).status,
    ).toBe(400);
  });

  test("deletes what the user decided", async () => {
    const remove: Init = { ...post("{}"), method: "DELETE" };

    expect(await statusOf(fakeUseCases(), `${PATH}/${ID}`, remove)).toBe(204);
    expect(
      await send(
        fakeUseCases({
          deleteScheduledCheck: () => ({ ok: false, reason: "not_found" }),
        }),
        `${PATH}/${ID}`,
        remove,
      ),
    ).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/repository-check", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/repository-check`;

  test("returns 204 after checking again", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("{}"))).toBe(204);
  });

  test("passes the product and the repository to the use case", async () => {
    const calls: Parameters<ApiUseCases["recheckRepository"]>[] = [];
    const useCases = fakeUseCases({
      recheckRepository: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post("{}"));

    expect(calls).toEqual([[ID, REPOSITORY_ID]]);
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      recheckRepository: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 503 with the kind of gh failure", async () => {
    const useCases = fakeUseCases({
      recheckRepository: async () => ({
        ok: false,
        reason: "unavailable",
        failure: "gh_timeout",
      }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 503,
      body: { code: "gh_timeout" },
    });
  });
});

describe("POST /api/products/:id/extension/check", () => {
  const PATH = `/api/products/${ID}/extension/check`;

  test("returns 204 after checking again", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("{}"))).toBe(204);
  });

  test("passes the product to the use case", async () => {
    const calls: Parameters<ApiUseCases["recheckProductExtension"]>[] = [];
    const useCases = fakeUseCases({
      recheckProductExtension: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post("{}"));

    expect(calls).toEqual([[ID]]);
  });

  test("returns 404 for an unknown product or one without an extension repository", async () => {
    const useCases = fakeUseCases({
      recheckProductExtension: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 503 with the kind of gh failure", async () => {
    const useCases = fakeUseCases({
      recheckProductExtension: async () => ({
        ok: false,
        reason: "unavailable",
        failure: "gh_timeout",
      }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 503,
      body: { code: "gh_timeout" },
    });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    expect(
      await statusOf(
        fakeUseCases(),
        "/api/products/not-a-uuid/extension/check",
        post("{}"),
      ),
    ).toBe(404);
  });

  test("returns 400 for a body that is not JSON", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("{"))).toBe(400);
  });
});

describe("PUT /api/products/:id/extension", () => {
  const PATH = `/api/products/${ID}/extension`;

  function put(body: string): Init {
    return {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  test("returns 204 after setting", async () => {
    const status = await statusOf(
      fakeUseCases(),
      PATH,
      put(JSON.stringify({ githubId: "R_kit" })),
    );

    expect(status).toBe(204);
  });

  test("passes the product and the id to the use case", async () => {
    const calls: Parameters<ApiUseCases["setProductExtension"]>[] = [];
    const useCases = fakeUseCases({
      setProductExtension: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, put(JSON.stringify({ githubId: "R_kit" })));

    expect(calls).toEqual([[ID, { githubId: "R_kit" }]]);
  });

  test.each([
    ["missing id", {}],
    ["id with a space", { githubId: "R 1" }],
    ["old body", { repository: "acme/blog-kit" }],
  ])(
    "returns 400 on the extension field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(
        fakeUseCases(),
        PATH,
        put(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "extension", code: "invalid_type" }] },
      });
    },
  );

  test("returns 400 for a repository it may not use", async () => {
    const useCases = fakeUseCases({
      setProductExtension: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "extension", code: "registered_as_work_repository" }],
      }),
    });

    const result = await send(
      useCases,
      PATH,
      put(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        errors: [{ field: "extension", code: "registered_as_work_repository" }],
      },
    });
  });

  test("returns 503 when gh cannot be used", async () => {
    const useCases = fakeUseCases({
      setProductExtension: async () => ({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: "gh_network" }],
      }),
    });

    const result = await send(
      useCases,
      PATH,
      put(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({
      status: 503,
      body: { errors: [{ field: "extension", code: "gh_network" }] },
    });
  });

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      setProductExtension: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      PATH,
      put(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("passes the only-if-empty flag to the use case", async () => {
    const calls: Parameters<ApiUseCases["setProductExtension"]>[] = [];
    const useCases = fakeUseCases({
      setProductExtension: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      PATH,
      put(JSON.stringify({ githubId: "R_kit", ifEmpty: true })),
    );

    expect(calls).toEqual([[ID, { githubId: "R_kit", ifEmpty: true }]]);
  });

  test("returns 409 when another repository is linked and only-if-empty was asked", async () => {
    const useCases = fakeUseCases({
      setProductExtension: async () => ({ ok: false, reason: "occupied" }),
    });

    const result = await send(
      useCases,
      PATH,
      put(JSON.stringify({ githubId: "R_kit", ifEmpty: true })),
    );

    expect(result).toEqual({
      status: 409,
      body: { code: "extension_occupied" },
    });
  });

  test("returns 415 without a JSON content type", async () => {
    const status = await statusOf(fakeUseCases(), PATH, {
      method: "PUT",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
    });

    expect(status).toBe(415);
  });
});

describe("POST /api/products/:id/extension/repository", () => {
  const PATH = `/api/products/${ID}/extension/repository`;
  const BODY = JSON.stringify({ name: "blog-extension" });

  test("returns 201 with the name and whether the template was pushed", async () => {
    const result = await send(fakeUseCases(), PATH, post(BODY));

    expect(result).toEqual({
      status: 201,
      body: { fullName: "kumo-labs/blog-extension", templatePushed: true },
    });
  });

  test("returns 201 and says the template was not pushed", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: true,
        fullName: "kumo-labs/blog-extension",
        templatePushed: false,
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 201,
      body: { fullName: "kumo-labs/blog-extension", templatePushed: false },
    });
  });

  test("passes the product and the name to the use case", async () => {
    const calls: Parameters<ApiUseCases["createExtensionRepository"]>[] = [];
    const useCases = fakeUseCases({
      createExtensionRepository: async (...call) => {
        calls.push(call);
        return { ok: false, reason: "not_found" };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, { name: "blog-extension" }]]);
  });

  test.each([
    ["missing name", {}],
    ["name that is not a string", { name: 1 }],
  ])(
    "returns 400 on the name field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(
        fakeUseCases(),
        PATH,
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "name", code: "invalid_type" }] },
      });
    },
  );

  test("returns 400 for a name the use case refuses", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "too_long", max: 100 }],
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "name", code: "too_long", max: 100 }] },
    });
  });

  test("returns 503 when gh cannot be used", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "name", code: "gh_unauthenticated" }],
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 503,
      body: { errors: [{ field: "name", code: "gh_unauthenticated" }] },
    });
  });

  test("returns 503 with a code when the bundled template cannot be read", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "template_unreadable",
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 503,
      body: { code: "template_unreadable" },
    });
  });

  test("returns 503 with a code when the git name or email of the user is not usable", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "git_identity_unusable",
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 503,
      body: { code: "git_identity_unusable" },
    });
  });

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "not_found",
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 409 when an extension repository is already linked", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "occupied",
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 409,
      body: { code: "extension_occupied" },
    });
  });

  test("returns 409 with the code when the factory holds new work", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "factory_held",
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 409,
      body: { code: "factory_held" },
    });
  });

  test("returns 409 with the name when the repository was created but not linked", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "not_linked",
        fullName: "kumo-labs/blog-extension",
        templatePushed: false,
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 409,
      body: {
        code: "created_not_linked",
        fullName: "kumo-labs/blog-extension",
        templatePushed: false,
      },
    });
  });

  test("returns 429 with the limit when the hourly bound is reached", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "rate_limited",
        limit: 5,
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 429,
      body: { code: "rate_limited", limit: 5 },
    });
  });

  test("returns 502 when it is not known whether the repository was created", async () => {
    const useCases = fakeUseCases({
      createExtensionRepository: async () => ({
        ok: false,
        reason: "unconfirmed",
      }),
    });

    const result = await send(useCases, PATH, post(BODY));

    expect(result).toEqual({
      status: 502,
      body: { code: "create_unconfirmed" },
    });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    expect(
      await statusOf(
        fakeUseCases(),
        "/api/products/not-a-uuid/extension/repository",
        post(BODY),
      ),
    ).toBe(404);
  });

  test("returns 415 without a JSON content type", async () => {
    const status = await statusOf(fakeUseCases(), PATH, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: BODY,
    });

    expect(status).toBe(415);
  });

  test("returns 400 for a body that is not JSON", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("{"))).toBe(400);
  });
});

describe("DELETE /api/products/:id/extension", () => {
  const PATH = `/api/products/${ID}/extension`;

  function clear(body: string): Init {
    return {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  const KIT = JSON.stringify({ githubId: "R_kit" });

  test("returns 204 after clearing", async () => {
    expect(await statusOf(fakeUseCases(), PATH, clear(KIT))).toBe(204);
  });

  test("passes the product and the expected id to the use case", async () => {
    const calls: Parameters<ApiUseCases["clearProductExtension"]>[] = [];
    const useCases = fakeUseCases({
      clearProductExtension: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, clear(KIT));

    expect(calls).toEqual([[ID, { githubId: "R_kit" }]]);
  });

  test.each([
    ["missing id", "{}"],
    ["id with a space", JSON.stringify({ githubId: "R 1" })],
  ])(
    "returns 400 on the extension field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(fakeUseCases(), PATH, clear(body));

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "extension", code: "invalid_type" }] },
      });
    },
  );

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      clearProductExtension: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(useCases, PATH, clear(KIT));

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 409 when another repository is linked now", async () => {
    const useCases = fakeUseCases({
      clearProductExtension: () => ({ ok: false, reason: "changed" }),
    });

    const result = await send(useCases, PATH, clear(KIT));

    expect(result).toEqual({
      status: 409,
      body: { code: "extension_changed" },
    });
  });
});

describe("GET /api/github/repositories", () => {
  test("returns the candidates and the time they were read", async () => {
    const useCases = fakeUseCases({
      listRepositoryCandidates: async () => ({
        ok: true,
        value: {
          fetchedAt: CREATED_AT,
          candidates: [
            { githubId: "R_1", fullName: "acme/web", isPrivate: true },
          ],
        },
      }),
    });

    const result = await send(useCases, "/api/github/repositories");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [{ githubId: "R_1", fullName: "acme/web", isPrivate: true }],
        fetchedAt: CREATED_AT.toISOString(),
      },
    });
  });

  test.each([
    ["no query", "/api/github/repositories", false],
    ["refresh", "/api/github/repositories?refresh=1", true],
  ])(
    "asks to read again only on refresh (%s)",
    async (_case, path, refresh) => {
      const calls: Parameters<ApiUseCases["listRepositoryCandidates"]>[] = [];
      const useCases = fakeUseCases({
        listRepositoryCandidates: async (...call) => {
          calls.push(call);
          return { ok: true, value: { fetchedAt: CREATED_AT, candidates: [] } };
        },
      });

      await send(useCases, path);

      expect(calls).toEqual([[{ refresh, purpose: "work" }]]);
    },
  );

  test.each<[string, string, "work" | "extension"]>([
    ["work", "/api/github/repositories?for=work", "work"],
    ["extension", "/api/github/repositories?for=extension", "extension"],
  ])(
    "asks for the candidates of a purpose (%s)",
    async (_case, path, purpose) => {
      const calls: Parameters<ApiUseCases["listRepositoryCandidates"]>[] = [];
      const useCases = fakeUseCases({
        listRepositoryCandidates: async (...call) => {
          calls.push(call);
          return { ok: true, value: { fetchedAt: CREATED_AT, candidates: [] } };
        },
      });

      await send(useCases, path);

      expect(calls).toEqual([[{ refresh: false, purpose }]]);
    },
  );

  test("returns 400 for another purpose", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/github/repositories?for=other",
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "for", code: "invalid_type" }] },
    });
  });

  test("returns 400 for another refresh value", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/github/repositories?refresh=yes",
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "refresh", code: "invalid_type" }] },
    });
  });

  test("returns 503 with the kind of gh failure", async () => {
    const useCases = fakeUseCases({
      listRepositoryCandidates: async () => ({
        ok: false,
        failure: "gh_unauthenticated",
      }),
    });

    const result = await send(useCases, "/api/github/repositories");

    expect(result).toEqual({
      status: 503,
      body: { code: "gh_unauthenticated" },
    });
  });
});

describe("product routes", () => {
  test.each([
    ["add a product", "POST", "/api/products", '{"name":1}', "name"],
    ["rename a product", "PATCH", `/api/products/${ID}`, '{"name":1}', "name"],
    ["restore a product", "POST", `/api/products/${ID}/restore`, "[]", ""],
    [
      "add a repository",
      "POST",
      `/api/products/${ID}/repositories`,
      '{"repository":1}',
      "repository",
    ],
    [
      "restore a repository",
      "POST",
      `/api/products/${ID}/repositories/restore`,
      '{"fullName":1}',
      "repository",
    ],
  ])(
    "return 400 for a body of the wrong shape (%s)",
    async (_case, method, path, body, field) => {
      const result = await send(fakeUseCases(), path, {
        method,
        headers: { "Content-Type": "application/json" },
        body,
      });

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field, code: "invalid_type" }] },
      });
    },
  );

  test("return 404 for a product id that is not a UUID before reading the body", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/products/not-a-uuid",
      patch("{"),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

const SERVER_COMMIT = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";

describe("GET /api/factory", () => {
  test("returns the factory state with ISO times", async () => {
    const useCases = fakeUseCases({
      getFactory: async () => ({
        settings: { ...DEFAULT_FACTORY_SETTINGS, autoRun: true },
        login: {
          loggedIn: true,
          expiresAt: FINISHED_AT,
          command: LOGIN_COMMAND,
        },
        usage: {
          status: "allowed_warning",
          resetsAt: STARTED_AT,
          limitType: "five_hour",
          observedAt: STARTED_AT,
          windows: [
            { key: "five_hour", utilization: 0.85, resetsAt: FINISHED_AT },
            { key: "seven_day", utilization: 0.2, resetsAt: STARTED_AT },
          ],
        },
        usageBlockingWindow: {
          key: "five_hour",
          utilization: 0.85,
          resetsAt: FINISHED_AT,
        },
        running: true,
        inFlight: true,
        holdUntilMs: null,
        idleReason: "busy",
        inReviewCount: 3,
        pausedCount: 1,
        awaitingInputCount: 0,
        gateReviewCount: 0,
        inputQueuedCount: 0,
        configsUnread: false,
        usageLimitEndsAtMs: 1_800_000_000_000,
        fixLimit: 2,
        blocked: [{ workItemId: ANCHOR, reason: "missing_config" }],
        attention: [
          {
            key: "idle:gh_missing",
            kind: "start_blocked",
            reason: "gh_missing",
          },
        ],
        version: { commit: SERVER_COMMIT, tag: "v0.2.0" },
        update: { kind: "available", tag: "v0.22.0", blocker: "dirty" },
        githubIntake: {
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
        },
        away: null,
        checkablePullRequests: [],
        hasLastAway: false,
        scheduledChecks: "none",
      }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result).toEqual({
      status: 200,
      body: {
        settings: {
          autoRun: true,
          keepAwake: true,
          issueIntake: false,
          pullRequestReview: false,
          pullRequestReviewPosting: false,
          reviewDraft: "others",
          reviewFindingFix: true,
          prePrReview: false,
          mergedAudit: false,
          autoUpdate: false,
          autoUpdateIntervalHours: 3,
          timeLimitMinutes: 60,
          budgetUsd: 10,
          usageThresholdPercent: 80,
          weeklyUsageThresholdPercent: 90,
          reviewBacklogLimit: 3,
          parallelRuns: 1,
          parallelWrites: 1,
          parallelDockerRuns: 1,
          issueLabelPrefix: "afk",
          auditItemDestination: null,
          agentModel: null,
          agentEffort: null,
          reviewEffort: null,
          planModel: null,
          reviewModel: null,
          textModel: null,
          readinessModel: null,
          commitSignature:
            "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
          ...LIMIT_DEFAULTS.values,
          ...COUNT_LIMIT_DEFAULTS,
        },
        countLimitDefaults: COUNT_LIMIT_DEFAULTS,
        issueLabelSuffix: "-agent",
        defaultCommitSignature:
          "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
        limitDefaults: LIMIT_DEFAULTS,
        login: {
          loggedIn: true,
          expiresAt: "2026-12-04T09:40:00.000Z",
          command: LOGIN_COMMAND,
        },
        usage: {
          status: "allowed_warning",
          resetsAt: "2026-12-04T09:00:00.000Z",
          limitType: "five_hour",
          windows: [
            {
              key: "five_hour",
              utilization: 0.85,
              resetsAt: "2026-12-04T09:40:00.000Z",
            },
            {
              key: "seven_day",
              utilization: 0.2,
              resetsAt: "2026-12-04T09:00:00.000Z",
            },
          ],
        },
        usageBlockingWindow: {
          key: "five_hour",
          utilization: 0.85,
          resetsAt: "2026-12-04T09:40:00.000Z",
        },
        running: true,
        inFlight: true,
        hold: null,
        idleReason: "busy",
        inReviewCount: 3,
        pausedCount: 1,
        awaitingInputCount: 0,
        gateReviewCount: 0,
        inputQueuedCount: 0,
        configsUnread: false,
        usageLimitEndsAt: "2027-01-15T08:00:00.000Z",
        fixLimit: 2,
        blocked: [{ workItemId: ANCHOR, reason: "missing_config" }],
        attention: [
          {
            key: "idle:gh_missing",
            kind: "start_blocked",
            reason: "gh_missing",
          },
        ],
        version: { commit: SERVER_COMMIT, tag: "v0.2.0" },
        update: { kind: "available", tag: "v0.22.0", blocker: "dirty" },
        githubIntake: {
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
        },
        away: null,
        checkablePullRequests: [],
        hasLastAway: false,
        scheduledChecks: "none",
      },
    });
  });

  test("keeps the unknown times as null", async () => {
    const useCases = fakeUseCases({
      getFactory: async () => ({
        settings: DEFAULT_FACTORY_SETTINGS,
        login: { loggedIn: true, expiresAt: null, command: LOGIN_COMMAND },
        usage: {
          status: "rejected",
          resetsAt: null,
          limitType: null,
          observedAt: STARTED_AT,
          windows: [],
        },
        usageBlockingWindow: null,
        running: false,
        inFlight: false,
        holdUntilMs: null,
        idleReason: null,
        inReviewCount: 0,
        pausedCount: 0,
        awaitingInputCount: 0,
        gateReviewCount: 0,
        inputQueuedCount: 0,
        configsUnread: false,
        usageLimitEndsAtMs: null,
        fixLimit: 2,
        blocked: [],
        attention: [],
        version: { commit: null, tag: null },
        update: { kind: "unknown" },
        githubIntake: {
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
        },
        away: null,
        checkablePullRequests: [],
        hasLastAway: false,
        scheduledChecks: "none",
      }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result.body).toMatchObject({
      login: { expiresAt: null },
      usage: { resetsAt: null, limitType: null, windows: [] },
      usageBlockingWindow: null,
      usageLimitEndsAt: null,
    });
  });

  test("returns null usage before the agent reported any", async () => {
    const result = await send(fakeUseCases(), "/api/factory");

    expect(result.body).toMatchObject({ usage: null });
  });

  test("keeps an unknown version as null", async () => {
    const result = await send(fakeUseCases(), "/api/factory");

    expect(result.body).toMatchObject({ version: { commit: null, tag: null } });
  });

  test("returns the state of the release watch", async () => {
    const result = await send(fakeUseCases(), "/api/factory");

    expect(result.body).toMatchObject({ update: { kind: "not-service" } });
  });

  test.each<[string, UpdateView, unknown]>([
    [
      "with the time as a string while the interval is not over",
      {
        kind: "available",
        tag: "v0.22.0",
        blocker: null,
        automatic: true,
        automaticNotBeforeMs: Date.parse("2026-12-25T06:20:00.000Z"),
      },
      {
        kind: "available",
        tag: "v0.22.0",
        blocker: null,
        automatic: true,
        automaticNotBefore: "2026-12-25T06:20:00.000Z",
      },
    ],
    [
      "that waits under a failure, with the time as a string",
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: null,
        retry: { tag: "v0.23.0" },
        automaticNext: {
          tag: "v0.23.0",
          notBeforeMs: Date.parse("2026-12-25T06:20:00.000Z"),
        },
      },
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: null,
        retry: { tag: "v0.23.0" },
        automaticNext: {
          tag: "v0.23.0",
          notBefore: "2026-12-25T06:20:00.000Z",
        },
      },
    ],
    [
      "under a failure, without a time when nothing waits",
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: null,
        retry: null,
      },
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: null,
        retry: null,
      },
    ],
    [
      "without a time when there is nothing to wait for",
      { kind: "available", tag: "v0.22.0", blocker: null, automatic: true },
      { kind: "available", tag: "v0.22.0", blocker: null, automatic: true },
    ],
  ])("returns a new release %s", async (_name, update, expected) => {
    const base = fakeUseCases();
    const result = await send(
      {
        ...base,
        getFactory: async () => ({ ...(await base.getFactory()), update }),
      },
      "/api/factory",
    );

    const body = z.object({ update: z.unknown() }).parse(result.body);
    expect(body.update).toEqual(expected);
  });
});

describe("PATCH /api/factory/settings", () => {
  type SettingsInput = Parameters<ApiUseCases["updateFactorySettings"]>[0];

  test("returns 204 after a change", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/settings",
      patch(JSON.stringify({ autoRun: true })),
    );

    expect(status).toBe(204);
  });

  test("passes only the sent fields to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ reviewBacklogLimit: 5, extra: 1 })),
    );

    expect(inputs).toEqual([{ reviewBacklogLimit: 5 }]);
  });

  test("passes the issue label prefix to the use case as it is", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ issueLabelPrefix: "Not Valid" })),
    );

    expect(inputs).toEqual([{ issueLabelPrefix: "Not Valid" }]);
  });

  test("passes the destination of the audit items to the use case as it is", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(
        JSON.stringify({
          auditItemDestination: { productId: "p", repository: "acme/api" },
        }),
      ),
    );

    expect(inputs).toEqual([
      { auditItemDestination: { productId: "p", repository: "acme/api" } },
    ]);
  });

  test("passes the keep-awake field to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ keepAwake: false })),
    );

    expect(inputs).toEqual([{ keepAwake: false }]);
  });

  test("passes the Issue intake field to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ issueIntake: true })),
    );

    expect(inputs).toEqual([{ issueIntake: true }]);
  });

  test.each<[string, object, FieldError]>([
    [
      "an invalid value",
      { budgetUsd: 1000 },
      { field: "budgetUsd", code: "invalid_value" },
    ],
    [
      "an out of range value",
      { timeLimitMinutes: 4 },
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
    ],
  ])(
    "returns 400 with the errors from the rules (%s)",
    async (_case, body, error) => {
      const useCases = fakeUseCases({
        updateFactorySettings: () => ({ ok: false, errors: [error] }),
      });

      const result = await send(
        useCases,
        "/api/factory/settings",
        patch(JSON.stringify(body)),
      );

      expect(result).toEqual({ status: 400, body: { errors: [error] } });
    },
  );

  test("passes the model and the effort, with null for not set, to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(
        JSON.stringify({
          agentModel: "opus",
          agentEffort: null,
          reviewEffort: "xhigh",
        }),
      ),
    );

    expect(inputs).toEqual([
      { agentModel: "opus", agentEffort: null, reviewEffort: "xhigh" },
    ]);
  });

  test("passes a value that is not a number to the use case as sent", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ budgetUsd: "abc", timeLimitMinutes: null })),
    );

    expect(inputs).toEqual([{ budgetUsd: "abc", timeLimitMinutes: null }]);
  });

  test("returns the errors of every field at once", async () => {
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        const changes = validateFactorySettingsChanges(
          input,
          DEFAULT_FACTORY_SETTINGS,
        );
        return changes.ok
          ? { ok: true, value: DEFAULT_FACTORY_SETTINGS }
          : changes;
      },
    });

    const result = await send(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ timeLimitMinutes: 3, budgetUsd: "abc" })),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        errors: [
          {
            field: "timeLimitMinutes",
            code: "out_of_range",
            min: 5,
            max: 480,
            integer: true,
          },
          { field: "budgetUsd", code: "invalid_value" },
        ],
      },
    });
  });

  test.each([
    ["no fields", "{}", [{ field: "", code: "invalid_type" }]],
    [
      "only unknown fields",
      '{"extra":1}',
      [{ field: "", code: "invalid_type" }],
    ],
    [
      "wrong type",
      '{"autoRun":"yes"}',
      [{ field: "autoRun", code: "invalid_type" }],
    ],
    [
      "wrong type for keepAwake",
      '{"keepAwake":"yes"}',
      [{ field: "keepAwake", code: "invalid_type" }],
    ],
    [
      "wrong type for issueIntake",
      '{"issueIntake":"yes"}',
      [{ field: "issueIntake", code: "invalid_type" }],
    ],
    [
      "wrong type for pullRequestReview",
      '{"pullRequestReview":"yes"}',
      [{ field: "pullRequestReview", code: "invalid_type" }],
    ],
    [
      "wrong type for pullRequestReviewPosting",
      '{"pullRequestReviewPosting":"yes"}',
      [{ field: "pullRequestReviewPosting", code: "invalid_type" }],
    ],
    [
      "wrong type for reviewFindingFix",
      '{"reviewFindingFix":"yes"}',
      [{ field: "reviewFindingFix", code: "invalid_type" }],
    ],
    [
      "wrong type for prePrReview",
      '{"prePrReview":"yes"}',
      [{ field: "prePrReview", code: "invalid_type" }],
    ],
    [
      "wrong type for mergedAudit",
      '{"mergedAudit":"yes"}',
      [{ field: "mergedAudit", code: "invalid_type" }],
    ],
    [
      "wrong type for autoUpdate",
      '{"autoUpdate":"yes"}',
      [{ field: "autoUpdate", code: "invalid_type" }],
    ],
    ["not JSON", "{", [{ field: "", code: "invalid_type" }]],
  ])("returns 400 for a malformed body (%s)", async (_case, body, errors) => {
    const result = await send(
      fakeUseCases(),
      "/api/factory/settings",
      patch(body),
    );

    expect(result).toEqual({ status: 400, body: { errors } });
  });

  test("rejects a body that is not JSON by its content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/settings",
      patch(JSON.stringify({ autoRun: true }), "text/plain"),
    );

    expect(status).toBe(415);
  });
});

describe("GET /api/work-items/:id/runs", () => {
  test("returns the pattern that the run started with", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, pattern: "design_first" }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ pattern: "design_first" }] });
  });

  test("returns the runs with ISO times and the extensions as JSON", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          startSha: SHA,
          phase: "publishing",
          fixCount: 1,
          result: "failed",
          failureKind: "publish_failed",
          failureDetail: "rejected",
          finishedAt: FINISHED_AT,
          activeMs: 1_200_000,
          costUsd: 1.25,
          sessionId: "session-1",
          prNumber: 7,
          prUrl: "https://github.com/acme/blog/pull/7",
          placeKind: "confined",
          extensions: JSON.stringify(EXTENSION_RECORD),
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: RUN_ID,
            attempt: 1,
            repository: "acme/blog",
            branch: "feature/afk-12",
            startSha: SHA,
            phase: "publishing",
            pattern: null,
            fixCount: 1,
            result: "failed",
            failureKind: "publish_failed",
            limitStop: null,
            failureDetail: "rejected",
            failedCheck: null,
            startedAt: "2026-12-04T09:00:00.000Z",
            finishedAt: "2026-12-04T09:40:00.000Z",
            activeMs: 1_200_000,
            costUsd: 1.25,
            sessionId: "session-1",
            prNumber: 7,
            prUrl: "https://github.com/acme/blog/pull/7",
            report: null,
            reportUnreadable: false,
            reviewReport: null,
            reviewReportUnreadable: false,
            changeSummary: null,
            autoReview: null,
            reviewPost: null,
            reviewPostState: null,
            handoff: null,
            findingFixes: [],
            fixRereview: null,
            requirements: null,
            design: null,
            recording: null,
            screenshots: null,
            prePrReviews: [],
            placeKind: "confined",
            claudeCodeVersions: [],
            models: [],
            modelMismatch: false,
            efforts: [],
            costBreakdown: null,
            pauseReason: null,
            resumeRequested: false,
            pausedMs: 0,
            resumesAt: null,
            stopResume: "none",
            extensions: EXTENSION_RECORD,
            closeReason: null,
            prClosed: false,
            noCommitEnding: null,
            resolvesConflict: false,
            inputRequest: null,
            continuesInputRequest: null,
            requirementsRedo: null,
            requirementsRedone: false,
            requirementsRedoDigestAtDesign: null,
            designRedo: null,
            designRedone: false,
            mockupRevisions: [],
            originRunId: null,
            changeRequest: null,
          },
        ],
      },
    });
  });

  test("returns null for the places of a mockup revision that cannot be read back", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          mockupRevisions: [
            {
              runId: LISTED_RUN.id,
              number: 1,
              note: "Move the box.",
              places: null,
              requestedAt: LISTED_RUN.startedAt,
              result: null,
              costUsd: 0,
              activeMs: 0,
              finishedAt: null,
            },
          ],
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      status: 200,
      body: { items: [{ mockupRevisions: [{ number: 1, places: null }] }] },
    });
  });

  test("returns the versions of Claude Code that the launches of the run used", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        { ...LISTED_RUN, claudeCodeVersions: ["2.1.348", "2.1.349"] },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      status: 200,
      body: { items: [{ claudeCodeVersions: ["2.1.348", "2.1.349"] }] },
    });
  });

  test("returns the models that ran and whether one differed from the request", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          models: ["claude-sonnet-5-5", "claude-haiku-5-5"],
          modelMismatch: true,
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      status: 200,
      body: {
        items: [
          {
            models: ["claude-sonnet-5-5", "claude-haiku-5-5"],
            modelMismatch: true,
          },
        ],
      },
    });
  });

  test("returns the effort that was asked for and the one that was used", async () => {
    const efforts = [
      { requested: "high", actual: "medium", pending: false },
      { requested: null, actual: null, pending: true },
    ];
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, efforts }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      status: 200,
      body: { items: [{ efforts }] },
    });
  });

  test("returns the cost of each step of a run", async () => {
    const costBreakdown = {
      steps: [
        {
          label: "drawing_mockup" as const,
          costUsd: 0.35,
          parts: [{ model: "claude-opus-5-6", effort: null, costUsd: 0.35 }],
        },
        { label: "claim_checking" as const, costUsd: null, parts: [] },
      ],
      unrecordedUsd: 0.2,
    };
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, costBreakdown }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      status: 200,
      body: { items: [{ costBreakdown }] },
    });
  });

  describe("the pre-PR reviews", () => {
    const CREATED = new Date("2026-12-04T09:10:00.000Z");
    const REPORT = {
      outcome: "reviewed",
      stopReason: null,
      summary: "Looks fine.",
      findings: [
        {
          path: "src/a.ts",
          line: 3,
          label: "must",
          depth: null,
          aspect: null,
          title: "A title",
          body: "A body",
          checked: [],
        },
      ],
      unverified: ["Did not run it"],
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
    } as const;

    function reviewsOf(prePrReviews: ListedRun["prePrReviews"]) {
      const useCases = fakeUseCases({
        listRuns: () => [{ ...LISTED_RUN, prePrReviews }],
      });
      return send(useCases, `/api/work-items/${ID}/runs`);
    }

    test("returns a reviewed record with its report and an ISO time", async () => {
      const result = await reviewsOf([
        {
          runId: RUN_ID,
          headSha: SHA,
          outcome: "reviewed",
          reason: null,
          report: REPORT,
          costUsd: 0.75,
          activeMs: 4000,
          outsideReadCount: 0,
          forcedReason: null,
          createdAt: CREATED,
          fix: null,
        },
      ]);

      expect(result).toMatchObject({
        status: 200,
        body: {
          items: [
            {
              prePrReviews: [
                {
                  headSha: SHA,
                  outcome: "reviewed",
                  reason: null,
                  report: REPORT,
                  costUsd: 0.75,
                  activeMs: 4000,
                  createdAt: "2026-12-04T09:10:00.000Z",
                },
              ],
            },
          ],
        },
      });
    });

    test("returns whether the caution made the change a target", async () => {
      const result = await reviewsOf([
        {
          runId: RUN_ID,
          headSha: SHA,
          outcome: "skipped",
          reason: "budget_short",
          report: null,
          costUsd: 0,
          activeMs: 0,
          outsideReadCount: 0,
          forcedReason: "caution",
          createdAt: CREATED,
          fix: null,
        },
      ]);

      expect(result).toMatchObject({
        status: 200,
        body: { items: [{ prePrReviews: [{ forcedReason: "caution" }] }] },
      });
    });

    test("returns a skipped record with its reason and no report", async () => {
      const result = await reviewsOf([
        {
          runId: RUN_ID,
          headSha: SHA,
          outcome: "skipped",
          reason: "budget_short",
          report: null,
          costUsd: 0,
          activeMs: 0,
          outsideReadCount: 0,
          forcedReason: null,
          createdAt: CREATED,
          fix: null,
        },
      ]);

      expect(result).toMatchObject({
        status: 200,
        body: {
          items: [
            {
              prePrReviews: [
                {
                  headSha: SHA,
                  outcome: "skipped",
                  reason: "budget_short",
                  report: null,
                  costUsd: 0,
                  activeMs: 0,
                  createdAt: "2026-12-04T09:10:00.000Z",
                },
              ],
            },
          ],
        },
      });
    });

    const FIX = {
      runId: RUN_ID,
      headSha: SHA,
      createdAt: CREATED,
      state: "finished",
      outcome: "fixed",
      reason: null,
      fixedHeadSha: "f".repeat(40),
      findings: [
        { status: "fixed", reply: "Added the check" },
        { status: "declined", reply: "Out of scope" },
        { status: "unfixed" },
      ],
      costUsd: 0.4,
      activeMs: 9000,
    } as const;

    const reviewedWith = (fix: ListedRun["prePrReviews"][number]["fix"]) =>
      reviewsOf([
        {
          runId: RUN_ID,
          headSha: SHA,
          outcome: "reviewed",
          reason: null,
          report: REPORT,
          costUsd: 0.75,
          activeMs: 4000,
          outsideReadCount: 0,
          forcedReason: null,
          createdAt: CREATED,
          fix,
        },
      ]);

    test("returns the result of the fix of the findings", async () => {
      expect(await reviewedWith(FIX)).toMatchObject({
        status: 200,
        body: {
          items: [
            {
              prePrReviews: [
                {
                  fix: {
                    outcome: "fixed",
                    reason: null,
                    fixedHeadSha: "f".repeat(40),
                    costUsd: 0.4,
                    activeMs: 9000,
                  },
                },
              ],
            },
          ],
        },
      });
    });

    test("returns the answer of each finding, with no reply for a finding that could not be fixed", async () => {
      expect(await reviewedWith(FIX)).toMatchObject({
        body: {
          items: [
            {
              prePrReviews: [
                {
                  fix: {
                    findings: [
                      { status: "fixed", reply: "Added the check" },
                      { status: "declined", reply: "Out of scope" },
                      { status: "unfixed", reply: null },
                    ],
                  },
                },
              ],
            },
          ],
        },
      });
    });

    test("returns no fix for a record that has none", async () => {
      expect(await reviewedWith(null)).toMatchObject({
        body: { items: [{ prePrReviews: [{ fix: null }] }] },
      });
    });

    test("returns the reason that the fix kept no commit", async () => {
      expect(
        await reviewedWith({
          ...FIX,
          outcome: "not_fixed",
          reason: "ci_files",
          fixedHeadSha: null,
        }),
      ).toMatchObject({
        body: {
          items: [
            {
              prePrReviews: [
                { fix: { outcome: "not_fixed", reason: "ci_files" } },
              ],
            },
          ],
        },
      });
    });
  });

  describe("the design of a run", () => {
    const CREATED = new Date("2026-12-04T09:10:00.000Z");
    const DESIGN = {
      runId: RUN_ID,
      summary: "Add a search box",
      approach: "Filter the posts by title.",
      files: ["src/list.ts"],
      openQuestions: ["Should the search ignore case?"],
      digest: "d".repeat(64),
      costUsd: 0.5,
      activeMs: 4000,
      createdAt: CREATED,
      approvedAt: null,
      approvedDigest: null,
    };

    const REFUTED = {
      objections: [
        {
          label: "must",
          about: "approach",
          title: "SECRET title",
          body: "SECRET body",
          evidence: [{ kind: "code", path: "SECRET/a.ts", line: 1 }],
          answer: { status: "declined", reason: "SECRET reason" },
        },
      ],
      dropped: [
        { label: "imo", title: "SECRET dropped", reason: "no_evidence" },
      ],
    } satisfies Pick<
      Extract<FinishedDesignRefutation, { outcome: "refuted" }>,
      "objections" | "dropped"
    >;
    const REFUTATION: FinishedDesignRefutation = {
      ...REFUTED,
      state: "finished",
      runId: RUN_ID,
      createdAt: CREATED,
      costUsd: 0.9,
      activeMs: 2000,
      outcome: "refuted",
      reason: null,
      answerStop: null,
    };

    function designOf(
      design: ListedRun["design"],
      designRefutation: ListedRun["designRefutation"] = null,
    ) {
      const useCases = fakeUseCases({
        listRuns: () => [{ ...LISTED_RUN, design, designRefutation }],
      });
      return send(useCases, `/api/work-items/${ID}/runs`);
    }

    test("returns the design with its digest and an ISO time", async () => {
      const result = await designOf(DESIGN);

      expect(result).toMatchObject({
        status: 200,
        body: {
          items: [
            {
              design: {
                summary: "Add a search box",
                approach: "Filter the posts by title.",
                files: ["src/list.ts"],
                openQuestions: ["Should the search ignore case?"],
                digest: "d".repeat(64),
                costUsd: 0.5,
                activeMs: 4000,
                createdAt: "2026-12-04T09:10:00.000Z",
                approvedAt: null,
              },
            },
          ],
        },
      });
    });

    describe("with the questions of an overview", () => {
      const asked = (text: string, point: string) => ({
        text,
        options: [],
        recommended: null,
        reason: "",
        points: [point],
        when: null,
        redoOptions: [],
      });
      const overview = {
        ...PLAIN_OVERVIEW,
        questions: [asked("Which?", "a"), asked("Who?", "b")],
      };
      const ASKED = {
        ...DESIGN,
        overview,
        answers: [{ question: "Which?", points: ["a"], answer: "MIT" }],
      };
      const APPROVED = {
        ...ASKED,
        approvedAt: new Date("2026-12-04T09:30:00.000Z"),
        approvedDigest: DESIGN.digest,
      };

      test("returns the questions, and no answer before the approval", async () => {
        expect(await designOf(ASKED)).toMatchObject({
          body: { items: [{ design: { overview, answers: [] } }] },
        });
      });

      test("returns the answers of an approved design, and null for a question that was left", async () => {
        expect(await designOf(APPROVED)).toMatchObject({
          body: {
            items: [
              {
                design: {
                  answers: [
                    { question: "Which?", answer: "MIT" },
                    { question: "Who?", answer: null },
                  ],
                },
              },
            ],
          },
        });
      });

      const { answers: _answers, ...UNANSWERED } = APPROVED;
      const { overview: _overview, ...UNDRAWN } = APPROVED;

      test.each([
        ["nobody answered", UNANSWERED],
        ["the overview cannot be read back", UNDRAWN],
      ])(
        "returns no answers of an approved design when %s",
        async (_name, design) => {
          expect(await designOf(design)).toMatchObject({
            body: { items: [{ design: { answers: [] } }] },
          });
        },
      );
    });

    test("returns no split for a design without the field of the split", async () => {
      const result = await designOf(DESIGN);

      expect(result).toMatchObject({
        body: { items: [{ design: { split: null } }] },
      });
    });

    test("returns the impact and the sections of a design, and null for one stored before them", async () => {
      const details = {
        impact: "The drafts use the same list.",
        sections: [{ kind: "test" as const, text: "Narrow the list." }],
      };

      expect([
        await designOf({ ...DESIGN, details }),
        await designOf(DESIGN),
      ]).toMatchObject([
        { body: { items: [{ design: { details } }] } },
        { body: { items: [{ design: { details: null } }] } },
      ]);
    });

    test("returns what the approval of a design depends on, and null for one stored before it", async () => {
      const decision = {
        irreversible: ["The notes are deleted."],
        personSteps: [{ at: "after_merge" as const, text: "Turn it on." }],
        notDoing: ["Search by date"],
        alternatives: [{ option: "A new page", reason: "One more click" }],
      };

      expect([
        await designOf({ ...DESIGN, decision }),
        await designOf(DESIGN),
      ]).toMatchObject([
        { body: { items: [{ design: { decision } }] } },
        { body: { items: [{ design: { decision: null } }] } },
      ]);
    });

    test("returns no refutation for a design without a record of it", async () => {
      expect(await designOf(DESIGN)).toMatchObject({
        body: { items: [{ design: { refutation: null } }] },
      });
    });

    test("returns the refutation of a design with its objections and answers", async () => {
      const { objections, dropped } = REFUTED;

      expect(await designOf(DESIGN, REFUTATION)).toMatchObject({
        body: {
          items: [
            {
              design: {
                refutation: {
                  outcome: "refuted",
                  reason: null,
                  objections,
                  dropped,
                  answerStop: null,
                  costUsd: 0.9,
                  activeMs: 2000,
                },
              },
            },
          ],
        },
      });
    });

    test("returns empty lists for a refutation that did not finish", async () => {
      const result = await designOf(DESIGN, {
        state: "finished",
        runId: RUN_ID,
        createdAt: CREATED,
        costUsd: 0.2,
        activeMs: 100,
        outcome: "failed",
        reason: "time_cap",
      });

      expect(result).toMatchObject({
        body: {
          items: [
            {
              design: {
                refutation: {
                  outcome: "failed",
                  reason: "time_cap",
                  objections: [],
                  dropped: [],
                  answerStop: null,
                },
              },
            },
          ],
        },
      });
    });

    test("returns the split of a design with its children and the reason", async () => {
      const split = {
        children: [
          {
            title: "Add the box",
            description: "The box only.",
            criteria: [1, 2],
            order: 1,
            dependsOn: [],
          },
        ],
        noSplitReason: "",
      };

      const result = await designOf({ ...DESIGN, split });

      expect(result).toMatchObject({
        body: { items: [{ design: { split } }] },
      });
    });

    test("returns no approval for a design that nobody approved", async () => {
      const result = await designOf(DESIGN);

      expect(result).toMatchObject({
        body: { items: [{ design: { approvedAt: null } }] },
      });
    });

    test("returns the time of the approval as ISO text for a design that a person approved", async () => {
      const result = await designOf({
        ...DESIGN,
        approvedAt: new Date("2026-12-04T09:30:00.000Z"),
        approvedDigest: DESIGN.digest,
      });

      expect(result).toMatchObject({
        body: {
          items: [{ design: { approvedAt: "2026-12-04T09:30:00.000Z" } }],
        },
      });
    });

    test("returns no approval when the approval was for another text of the design", async () => {
      const result = await designOf({
        ...DESIGN,
        approvedAt: new Date("2026-12-04T09:30:00.000Z"),
        approvedDigest: "e".repeat(64),
      });

      expect(result).toMatchObject({
        body: { items: [{ design: { approvedAt: null } }] },
      });
    });

    test("does not return the id of the run inside the design", async () => {
      const result = await designOf(DESIGN);

      expect(JSON.stringify(result.body)).not.toContain('"runId":"run-1"}');
    });

    test("returns null for a run without a design", async () => {
      const result = await designOf(null);

      expect(result).toMatchObject({
        status: 200,
        body: { items: [{ design: null }] },
      });
    });
  });

  describe("the requirements of a run", () => {
    const CREATED = new Date("2026-12-04T09:10:00.000Z");
    const APPROVED = new Date("2026-12-04T09:30:00.000Z");
    const REQUIREMENTS = {
      runId: RUN_ID,
      summary: "Search the posts by keyword",
      acceptanceCriteria: ["A keyword narrows the list."],
      constraints: ["The list still shows within one second."],
      outOfScope: ["Searching the body"],
      openQuestions: ["Should the search ignore case?"],
      digest: "d".repeat(64),
      costUsd: 0.5,
      activeMs: 4000,
      createdAt: CREATED,
      approvedAt: null,
      approvedDigest: null,
    };

    function requirementsOf(requirements: ListedRun["requirements"]) {
      const useCases = fakeUseCases({
        listRuns: () => [{ ...LISTED_RUN, requirements }],
      });
      return send(useCases, `/api/work-items/${ID}/runs`);
    }

    test("returns the requirements with their digest and an ISO time", async () => {
      const result = await requirementsOf(REQUIREMENTS);

      expect(result).toMatchObject({
        status: 200,
        body: {
          items: [
            {
              requirements: {
                summary: "Search the posts by keyword",
                acceptanceCriteria: ["A keyword narrows the list."],
                constraints: ["The list still shows within one second."],
                outOfScope: ["Searching the body"],
                openQuestions: ["Should the search ignore case?"],
                digest: "d".repeat(64),
                createdAt: "2026-12-04T09:10:00.000Z",
                approvedAt: null,
              },
            },
          ],
        },
      });
    });

    test("returns the time of the approval as ISO text for requirements that a person approved", async () => {
      const result = await requirementsOf({
        ...REQUIREMENTS,
        approvedAt: APPROVED,
        approvedDigest: REQUIREMENTS.digest,
      });

      expect(result).toMatchObject({
        body: {
          items: [{ requirements: { approvedAt: "2026-12-04T09:30:00.000Z" } }],
        },
      });
    });

    test("returns no approval when the approval was for another text of the requirements", async () => {
      const result = await requirementsOf({
        ...REQUIREMENTS,
        approvedAt: APPROVED,
        approvedDigest: "e".repeat(64),
      });

      expect(result).toMatchObject({
        body: { items: [{ requirements: { approvedAt: null } }] },
      });
    });

    test("returns null for a run without requirements", async () => {
      const result = await requirementsOf(null);

      expect(result).toMatchObject({
        status: 200,
        body: { items: [{ requirements: null }] },
      });
    });
  });

  describe("the posting of a review", () => {
    const POSTED_AT = new Date("2026-12-11T09:00:00.000Z");
    const POST = {
      state: "posted_draft",
      reason: null,
      attempts: 1,
      url: "https://github.com/acme/blog/pull/7#pullrequestreview-77",
      draft: true,
      headMoved: null,
      status: null,
      updatedAt: POSTED_AT,
    } as const;
    const READS = {
      started: 1,
      audited: 1,
      reads: 4,
      matched: 4,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    };

    // 再レビューの始まり方を持たない呼び出しは、最初のレビューとして扱う。
    async function reviewPostOf(
      reviewPost: Omit<
        NonNullable<ListedRun["reviewPost"]>,
        | "trigger"
        | "followsHeadSha"
        | "replyStreak"
        | "lineComments"
        | "requested"
        | "postRequest"
        | "reviewOn"
        | "rereviewLimit"
        | "threadResolves"
        | "unreadFiles"
      > &
        Partial<NonNullable<ListedRun["reviewPost"]>>,
    ): Promise<unknown> {
      const useCases = fakeUseCases({
        listRuns: () => [
          {
            ...LISTED_RUN,
            reviewPost: {
              trigger: "label",
              followsHeadSha: null,
              replyStreak: 0,
              lineComments: 0,
              requested: false,
              postRequest: "unavailable",
              reviewOn: true,
              rereviewLimit: 3,
              threadResolves: [],
              unreadFiles: null,
              ...reviewPost,
            },
          },
        ],
      });
      const result = await send(useCases, `/api/work-items/${ID}/runs`);
      return result.body;
    }

    test("says that a draft is not watched any more", async () => {
      const body = await reviewPostOf({
        post: POST,
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: true,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { post: { unwatched: true } } }],
      });
    });

    test("returns the resolves of the threads of the previous review, as they were counted", async () => {
      const body = await reviewPostOf({
        post: POST,
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
        threadResolves: [
          { state: "resolved", reason: null, retry: true, count: 2 },
          { state: "failed", reason: "rejected", retry: false, count: 1 },
        ],
      });

      expect(body).toMatchObject({
        items: [
          {
            reviewPost: {
              threadResolves: [
                { state: "resolved", reason: null, retry: true, count: 2 },
                { state: "failed", reason: "rejected", retry: false, count: 1 },
              ],
            },
          },
        ],
      });
    });

    test("returns the posting state with the time as ISO text, and the state word", async () => {
      const body = await reviewPostOf({
        post: POST,
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
      });

      expect(body).toMatchObject({
        items: [
          {
            reviewPostState: "posted_draft",
            handoff: null,
            findingFixes: [],
            fixRereview: null,
            reviewPost: {
              enabled: true,
              readsCheck: "confined",
              readCount: 4,
              post: {
                state: "posted_draft",
                reason: null,
                attempts: 1,
                url: POST.url,
                draft: true,
                status: null,
                updatedAt: "2026-12-11T09:00:00.000Z",
              },
            },
          },
        ],
      });
    });

    test("returns how the review started, which review it follows and how many automatic re-reviews are left", async () => {
      const body = await reviewPostOf({
        post: POST,
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
        trigger: "reply",
        followsHeadSha: "c".repeat(40),
        replyStreak: 2,
        lineComments: 4,
      });

      expect(body).toMatchObject({
        items: [
          {
            reviewPost: {
              trigger: "reply",
              followsHeadSha: "c".repeat(40),
              rereviewsLeft: 1,
              rereviewLimit: 3,
              lineComments: 4,
            },
          },
        ],
      });
    });

    test("counts the automatic re-reviews that are left from the limit in effect", async () => {
      const body = await reviewPostOf({
        post: POST,
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
        trigger: "reply",
        replyStreak: 2,
        rereviewLimit: 7,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { rereviewsLeft: 5, rereviewLimit: 7 } }],
      });
    });

    test("says that no automatic re-review is left when the streak reached the limit", async () => {
      const body = await reviewPostOf({
        post: POST,
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
        trigger: "reply",
        replyStreak: 3,
        lineComments: 0,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { rereviewsLeft: 0 } }],
      });
    });

    test("says that a refusal that used up its attempts is final", async () => {
      const body = await reviewPostOf({
        post: { ...POST, state: "failed", reason: "rejected", attempts: 3 },
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { post: { state: "failed", final: true } } }],
      });
    });

    test("says that a refusal with attempts left is not final", async () => {
      const body = await reviewPostOf({
        post: { ...POST, state: "failed", reason: "rejected", attempts: 1 },
        mode: "read_only",
        reads: READS,
        enabled: true,
        draftUnwatched: false,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { post: { final: false } } }],
      });
    });

    test("says that the reads could not be confirmed", async () => {
      const body = await reviewPostOf({
        post: null,
        mode: "read_only",
        reads: { ...READS, matched: 0 },
        enabled: true,
        draftUnwatched: false,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { readsCheck: "unconfirmed" } }],
      });
    });

    test("says that the reads went outside of the worktree", async () => {
      const body = await reviewPostOf({
        post: null,
        mode: "read_only",
        reads: { ...READS, outside: 2 },
        enabled: false,
        draftUnwatched: false,
      });

      expect(body).toMatchObject({
        items: [
          {
            reviewPostState: null,
            handoff: null,
            findingFixes: [],
            fixRereview: null,
            reviewPost: { enabled: false, readsCheck: "outside", post: null },
          },
        ],
      });
    });

    test("does not judge the reads of a run that could run the code", async () => {
      const body = await reviewPostOf({
        post: null,
        mode: "executing",
        reads: { ...READS, outside: 2 },
        enabled: true,
        draftUnwatched: false,
      });

      expect(body).toMatchObject({
        items: [{ reviewPost: { readsCheck: null } }],
      });
    });
  });

  test("returns the change summary of a run, with the name of each kind", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "succeeded",
          changeSummary: {
            fileCount: 3,
            addedLines: 40,
            deletedLines: 5,
            binaryFileCount: 1,
            productionLines: null,
            flags: [{ kind: "dependencies", count: 2 }],
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        {
          changeSummary: {
            fileCount: 3,
            addedLines: 40,
            deletedLines: 5,
            binaryFileCount: 1,
            productionLines: null,
            flags: [
              {
                kind: "dependencies",
                label: "依存",
                count: 2,
              },
            ],
          },
        },
      ],
    });
  });

  test("returns the reasons of the post-PR review requested automatically, with their names", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "succeeded",
          autoReviewReasons: ["caution", "many_lines"],
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        {
          autoReview: {
            reasons: [
              { code: "caution", reason: "注意が必要な変更" },
              { code: "many_lines", reason: "大きい変更" },
            ],
          },
        },
      ],
    });
  });

  test("returns the run that created the pull request and the request of a revision run", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          originRunId: "run-0",
          changeRequest: {
            entries: [
              {
                id: "entry-1",
                kind: "screen",
                github: null,
                body: "Rename the helper.",
                reply: null,
              },
            ],
            requestedAt: STARTED_AT,
            findingStatuses: new Map(),
            posts: new Map(),
            resolves: new Map(),
            notice: null,
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        {
          originRunId: "run-0",
          changeRequest: {
            entries: [
              {
                id: "entry-1",
                kind: "screen",
                github: null,
                body: "Rename the helper.",
                reply: null,
              },
            ],
            requestedAt: STARTED_AT.toISOString(),
          },
        },
      ],
    });
  });

  test("returns the report of an investigation run as it is stored", async () => {
    const report: InvestigationReport = {
      overview: "What the cache does.",
      conclusion: "The cache is stale.",
      confidence: "medium",
      confidenceReason: "I read the code.",
      findings: [{ title: "Cache", body: "Old.", references: ["a.ts:1"] }],
      scope: ["Read src/cache/"],
      unverified: ["Production"],
      nextSteps: ["Add a TTL"],
      unstructured: false,
      truncated: false,
    };
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, result: "succeeded", report }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ report }] });
  });

  test("returns the reply of the agent to an entry with an ISO time", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          originRunId: "run-0",
          changeRequest: {
            entries: [
              {
                id: "entry-1",
                kind: "screen",
                github: null,
                body: "Why is it named so?",
                reply: {
                  kind: "answer",
                  body: "On purpose.",
                  repliedAt: STARTED_AT,
                },
              },
            ],
            requestedAt: STARTED_AT,
            findingStatuses: new Map(),
            posts: new Map(),
            resolves: new Map(),
            notice: null,
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        {
          changeRequest: {
            entries: [
              {
                reply: {
                  kind: "answer",
                  body: "On purpose.",
                  repliedAt: STARTED_AT.toISOString(),
                },
              },
            ],
          },
        },
      ],
    });
  });

  test("returns how the run ended a finding that it was asked to fix", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          originRunId: "run-0",
          changeRequest: {
            entries: [
              {
                id: "entry-1",
                kind: "review_finding",
                github: null,
                finding: {
                  reviewRunId: "run-review",
                  index: 0,
                  reviewedHeadSha: SHA,
                  label: "nits",
                  depth: null,
                  path: "src/a.ts",
                  line: 12,
                  title: "Reads twice",
                },
                body: "",
                reply: null,
              },
            ],
            requestedAt: STARTED_AT,
            findingStatuses: new Map([["entry-1", "failed"]]),
            posts: new Map(),
            resolves: new Map(),
            notice: null,
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        { changeRequest: { entries: [{ finding: { status: "failed" } }] } },
      ],
    });
  });

  test("returns the state of the post of a reply, and whether it will be tried again", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          originRunId: "run-0",
          changeRequest: {
            entries: [
              {
                id: "entry-1",
                kind: "issue_comment",
                github: null,
                body: "Why?",
                reply: {
                  kind: "answer",
                  body: "On purpose.",
                  repliedAt: STARTED_AT,
                },
              },
            ],
            requestedAt: STARTED_AT,
            findingStatuses: new Map(),
            posts: new Map([
              [
                "entry-1",
                {
                  state: "failed",
                  reason: "rejected",
                  attempts: 1,
                  url: null,
                  updatedAt: STARTED_AT,
                },
              ],
            ]),
            resolves: new Map([
              [
                "entry-1",
                {
                  state: "failed",
                  reason: "rejected",
                  attempts: 1,
                  updatedAt: STARTED_AT,
                },
              ],
            ]),
            notice: null,
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        {
          changeRequest: {
            entries: [
              {
                reply: {
                  post: {
                    state: "failed",
                    reason: "rejected",
                    url: null,
                    retry: true,
                    thread: {
                      state: "failed",
                      reason: "rejected",
                      retry: true,
                    },
                  },
                },
              },
            ],
            notice: null,
          },
        },
      ],
    });
  });

  test("stops saying that it will try again at the limit of attempts", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          changeRequest: {
            entries: [],
            requestedAt: STARTED_AT,
            findingStatuses: new Map(),
            posts: new Map(),
            resolves: new Map(),
            notice: {
              state: "failed",
              reason: "rejected",
              attempts: 3,
              url: null,
              updatedAt: STARTED_AT,
            },
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [
        {
          changeRequest: {
            notice: { state: "failed", reason: "rejected", retry: false },
          },
        },
      ],
    });
  });

  test("returns the close reason and whether the pull request was closed", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        { ...LISTED_RUN, closeReason: "defect", prClosed: true },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ closeReason: "defect", prClosed: true }],
    });
  });

  test("says how a run ended without a commit", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, noCommitEnding: "request_declined" }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ noCommitEnding: "request_declined" }],
    });
  });

  test("says that a run also resolves the conflict, without the commit", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, conflictHeadSha: "c".repeat(40) }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ resolvesConflict: true }] });
    expect(JSON.stringify(result.body)).not.toContain("c".repeat(40));
  });

  test("says whether a resume was requested", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "paused",
          pauseReason: "user",
          pausedAt: STARTED_AT,
          resumeRequestedAt: STARTED_AT,
          pausedMs: 1000,
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ pauseReason: "user", resumeRequested: true, pausedMs: 1000 }],
    });
  });

  test.each([
    [
      "a known reset",
      new Date("2026-12-04T10:00:00.000Z"),
      "2026-12-04T10:00:00.000Z",
    ],
    ["an unknown reset", null, "2026-12-04T09:30:00.000Z"],
  ] as const)(
    "returns when a usage-limit pause resumes (%s)",
    async (_case, resumeAt, expected) => {
      const useCases = fakeUseCases({
        listRuns: () => [
          {
            ...LISTED_RUN,
            result: "paused",
            pauseReason: "usage_limit",
            pausedAt: STARTED_AT,
            resumeAt,
          },
        ],
      });

      const result = await send(useCases, `/api/work-items/${ID}/runs`);

      expect(result.body).toMatchObject({ items: [{ resumesAt: expected }] });
    },
  );

  test("returns no resume time for a pause by the user", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "paused",
          pauseReason: "user",
          pausedAt: STARTED_AT,
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ resumesAt: null }] });
  });

  test("returns that the factory resumes a stopped run by itself", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "paused",
          pauseReason: "factory_stopped",
          pausedAt: STARTED_AT,
          stopResume: "will_resume",
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ pauseReason: "factory_stopped", stopResume: "will_resume" }],
    });
  });

  test("returns the name of the failed check", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "failed",
          failureKind: "checks_failed",
          failedCheck: "lint",
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ failedCheck: "lint" }] });
  });

  test("keeps the finish time and the extensions null until they are recorded", async () => {
    const useCases = fakeUseCases({ listRuns: () => [LISTED_RUN] });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ finishedAt: null, extensions: null }],
    });
  });

  test("accepts every kind and stage of the extension record", async () => {
    const record = EXTENSION_STAGES.flatMap((stage) =>
      EXTENSION_RECORD_KINDS.map((kind) => ({
        kind,
        name: `${kind} of ${stage}`,
        stage,
        sha: null,
      })),
    );
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, extensions: JSON.stringify(record) }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ extensions: record }] });
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      listRuns: (id) => {
        ids.push(id);
        return [];
      },
    });

    await send(useCases, `/api/work-items/${ID}/runs`);

    expect(ids).toEqual([ID]);
  });

  test("returns 404 for a work item that does not exist", async () => {
    const useCases = fakeUseCases({ listRuns: () => undefined });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid/runs",
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  describe("when the recorded extensions are broken", () => {
    let errorLog: Mock<typeof console.error>;

    beforeEach(() => {
      errorLog = spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      errorLog.mockRestore();
    });

    test("returns 500 instead of passing them on", async () => {
      const useCases = fakeUseCases({
        listRuns: () => [{ ...LISTED_RUN, extensions: '[{"kind":"x"}]' }],
      });

      const result = await send(useCases, `/api/work-items/${ID}/runs`);

      expect(result.status).toBe(500);
    });
  });
});

describe("POST /api/work-items/:id/retry", () => {
  type RetryResult = Awaited<ReturnType<ApiUseCases["retryWorkItem"]>>;

  test("returns 204 after retrying", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/retry`,
      restore(),
    );

    expect(status).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      retryWorkItem: async (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}/retry`, restore());

    expect(ids).toEqual([ID]);
  });

  test("retries as a human, so that a reported investigation can be redone", async () => {
    const entries: string[] = [];
    const useCases = fakeUseCases({
      retryWorkItem: async (_id, entry) => {
        entries.push(entry);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}/retry`, restore());

    expect(entries).toEqual(["human"]);
  });

  test.each<[string, RetryResult, number, unknown]>([
    [
      "not found",
      { ok: false, reason: "not_found" },
      404,
      { error: "Not Found" },
    ],
    [
      "not retryable",
      { ok: false, reason: "not_retryable" },
      409,
      { error: "Conflict", reason: "not_retryable" },
    ],
    [
      "split into children",
      { ok: false, reason: "split_not_retryable" },
      409,
      { error: "Conflict", reason: "split_not_retryable" },
    ],
  ])(
    "returns the status for the reason (%s)",
    async (_case, outcome, status, body) => {
      const useCases = fakeUseCases({ retryWorkItem: async () => outcome });

      const result = await send(
        useCases,
        `/api/work-items/${ID}/retry`,
        restore(),
      );

      expect(result).toEqual({ status, body });
    },
  );

  test("returns 404 for an id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid/retry",
      restore(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 400 for a body that is not an object", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}/retry`,
      restore("[]"),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });
});

describe("POST /api/work-items/:id/close-and-retry", () => {
  const PATH = `/api/work-items/${ID}/close-and-retry`;
  const BODY = JSON.stringify({ reason: "approach", prNumber: 7 });

  test("returns 204 after closing and starting over", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id, the close reason and the confirmed pull request to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      closeAndRetryWorkItem: async (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, { closeReason: "approach", prNumber: 7 }]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["not_closable", 409, { error: "Conflict", reason: "not_closable" }],
    ["pr_changed", 409, { error: "Conflict", reason: "pr_changed" }],
    ["conflict", 409, { error: "Conflict", reason: "conflict" }],
    [
      "closed_not_finished",
      409,
      { error: "Conflict", reason: "closed_not_finished" },
    ],
    ["not_retryable", 409, { error: "Conflict", reason: "not_retryable" }],
    ["factory_held", 409, { error: "Conflict", reason: "factory_held" }],
    ["close_failed", 503, { code: "close_failed" }],
    ["close_unconfirmed", 503, { code: "close_unconfirmed" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        closeAndRetryWorkItem: async () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({ status, body });
    },
  );

  test.each([
    ["no keys", "{}"],
    ["no pull request", JSON.stringify({ reason: "approach" })],
    ["no reason", JSON.stringify({ prNumber: 7 })],
    [
      "a reason that is not listed",
      JSON.stringify({ reason: "boring", prNumber: 7 }),
    ],
    [
      "a reason that is not a string",
      JSON.stringify({ reason: 1, prNumber: 7 }),
    ],
    [
      "a pull request number of 0",
      JSON.stringify({ reason: "approach", prNumber: 0 }),
    ],
    [
      "a negative pull request number",
      JSON.stringify({ reason: "approach", prNumber: -7 }),
    ],
    [
      "a fractional pull request number",
      JSON.stringify({ reason: "approach", prNumber: 7.5 }),
    ],
    [
      "a pull request number as a string",
      JSON.stringify({ reason: "approach", prNumber: "7" }),
    ],
    [
      "an extra key",
      JSON.stringify({ reason: "approach", prNumber: 7, force: true }),
    ],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 400 with the fields of the reason and the pull request", async () => {
    expect(await send(fakeUseCases(), PATH, post("{}"))).toEqual({
      status: 400,
      body: {
        errors: [
          { field: "reason", code: "invalid_type" },
          { field: "prNumber", code: "invalid_type" },
        ],
      },
    });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/close-and-retry";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/close-and-cancel", () => {
  const PATH = `/api/work-items/${ID}/close-and-cancel`;
  const BODY = JSON.stringify({ reason: "approach", prNumber: 7 });

  test("returns 204 after closing and canceling", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id, the close reason and the confirmed pull request to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      closeAndCancelWorkItem: async (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, { closeReason: "approach", prNumber: 7 }]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["not_closable", 409, { error: "Conflict", reason: "not_closable" }],
    ["pr_changed", 409, { error: "Conflict", reason: "pr_changed" }],
    ["conflict", 409, { error: "Conflict", reason: "conflict" }],
    [
      "closed_not_finished",
      409,
      { error: "Conflict", reason: "closed_not_finished" },
    ],
    ["factory_held", 409, { error: "Conflict", reason: "factory_held" }],
    ["close_failed", 503, { code: "close_failed" }],
    ["close_unconfirmed", 503, { code: "close_unconfirmed" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        closeAndCancelWorkItem: async () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({ status, body });
    },
  );

  test.each([
    ["no keys", "{}"],
    ["no pull request", JSON.stringify({ reason: "approach" })],
    ["no reason", JSON.stringify({ prNumber: 7 })],
    [
      "a reason that is not listed",
      JSON.stringify({ reason: "boring", prNumber: 7 }),
    ],
    [
      "a reason that is not a string",
      JSON.stringify({ reason: 1, prNumber: 7 }),
    ],
    [
      "a pull request number of 0",
      JSON.stringify({ reason: "approach", prNumber: 0 }),
    ],
    [
      "a negative pull request number",
      JSON.stringify({ reason: "approach", prNumber: -7 }),
    ],
    [
      "a fractional pull request number",
      JSON.stringify({ reason: "approach", prNumber: 7.5 }),
    ],
    [
      "a pull request number as a string",
      JSON.stringify({ reason: "approach", prNumber: "7" }),
    ],
    [
      "an extra key",
      JSON.stringify({ reason: "approach", prNumber: 7, force: true }),
    ],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 400 with the fields of the reason and the pull request", async () => {
    expect(await send(fakeUseCases(), PATH, post("{}"))).toEqual({
      status: 400,
      body: {
        errors: [
          { field: "reason", code: "invalid_type" },
          { field: "prNumber", code: "invalid_type" },
        ],
      },
    });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/close-and-cancel";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/confirm", () => {
  const PATH = `/api/work-items/${ID}/confirm`;
  const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03d";
  const BODY = JSON.stringify({ runId: RUN_ID });

  test("returns 204 after finishing the item", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id and the run that the person saw to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      confirmWorkItem: (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, { runId: RUN_ID }]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["not_confirmable", 409, { error: "Conflict", reason: "not_confirmable" }],
    ["run_changed", 409, { error: "Conflict", reason: "run_changed" }],
    ["conflict", 409, { error: "Conflict", reason: "conflict" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        confirmWorkItem: () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({ status, body });
    },
  );

  test.each([
    ["no keys", "{}"],
    ["a run that is not an id", JSON.stringify({ runId: "run-1" })],
    ["a run that is not a string", JSON.stringify({ runId: 1 })],
    ["an extra key", JSON.stringify({ runId: RUN_ID, force: true })],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/confirm";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/review-post", () => {
  const PATH = `/api/work-items/${ID}/review-post`;
  const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03d";
  const BODY = JSON.stringify({ runId: RUN_ID });

  test("returns 204 after it accepts the request", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id and the run that the person saw to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      requestReviewPost: async (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, { runId: RUN_ID }]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["not_postable", 409, { error: "Conflict", reason: "not_postable" }],
    ["run_changed", 409, { error: "Conflict", reason: "run_changed" }],
    [
      "pull_request_not_open",
      409,
      { error: "Conflict", reason: "pull_request_not_open" },
    ],
    ["head_moved", 409, { error: "Conflict", reason: "head_moved" }],
    ["conflict", 409, { error: "Conflict", reason: "conflict" }],
    ["read_failed", 503, { code: "read_failed" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        requestReviewPost: async () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({ status, body });
    },
  );

  test.each([
    ["no keys", "{}"],
    ["a run that is not an id", JSON.stringify({ runId: "run-1" })],
    ["an extra key", JSON.stringify({ runId: RUN_ID, force: true })],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/review-post";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/rereview", () => {
  const PATH = `/api/work-items/${ID}/rereview`;

  test("returns 204 after the use case started the re-review of the item", async () => {
    const calls: string[] = [];
    const useCases = fakeUseCases({
      requestRereview: async (id) => {
        calls.push(id);
        return { ok: true };
      },
    });

    expect([await statusOf(useCases, PATH, post("{}")), calls]).toEqual([
      204,
      [ID],
    ]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    [
      "not_rereviewable",
      409,
      { error: "Conflict", reason: "not_rereviewable" },
    ],
    ["head_moved", 409, { error: "Conflict", reason: "head_moved" }],
    ["read_failed", 503, { code: "read_failed" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        requestRereview: async () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post("{}"))).toEqual({ status, body });
    },
  );

  test("returns 400 for a body that is not an object", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("[]"))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/rereview";

    expect(await statusOf(fakeUseCases(), path, post("{}"))).toBe(404);
  });
});

describe("POST /api/work-items/:id/audit", () => {
  const PATH = `/api/work-items/${ID}/audit`;

  test("returns 201 with the audit item after it adds the audit", async () => {
    expect(await send(fakeUseCases(), PATH, post("{}"))).toEqual({
      status: 201,
      body: { id: "audit-id", number: 12 },
    });
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      requestMergedAudit: (id) => {
        ids.push(id);
        return { ok: true, item: { id: "audit-id", number: 12 } };
      },
    });

    await statusOf(useCases, PATH, post("{}"));

    expect(ids).toEqual([ID]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["not_auditable", 409, { error: "Conflict", reason: "not_auditable" }],
    ["already_audited", 409, { error: "Conflict", reason: "already_audited" }],
    [
      "repository_not_registered",
      409,
      { error: "Conflict", reason: "repository_not_registered" },
    ],
    [
      "records_unreadable",
      409,
      { error: "Conflict", reason: "records_unreadable" },
    ],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        requestMergedAudit: () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post("{}"))).toEqual({ status, body });
    },
  );

  test("returns 400 for a body that is not an object", async () => {
    expect(await send(fakeUseCases(), PATH, post("[]"))).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/audit";

    expect(await statusOf(fakeUseCases(), path, post("{}"))).toBe(404);
  });
});

describe("POST /api/work-items/:id/issue-changes/ack", () => {
  const PATH = `/api/work-items/${ID}/issue-changes/ack`;
  const BODY = JSON.stringify({ latestAt: "2026-12-10T10:00:00.000Z" });

  test("returns 204 after it acknowledges the changes", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id and the time that the person saw to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      acknowledgeIssueChanges: (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, { seenAt: new Date("2026-12-10T10:00:00.000Z") }],
    ]);
  });

  test("returns 404 for an item that is not there", async () => {
    const useCases = fakeUseCases({
      acknowledgeIssueChanges: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    ["no keys", "{}"],
    ["a time that is not a time", JSON.stringify({ latestAt: "yesterday" })],
    ["a time that is not a string", JSON.stringify({ latestAt: 1 })],
    [
      "an extra key",
      JSON.stringify({ latestAt: "2026-12-10T10:00:00.000Z", all: true }),
    ],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/issue-changes/ack";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/continue", () => {
  const PATH = `/api/work-items/${ID}/continue`;
  const REQUEST_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03e";
  const BODY = JSON.stringify({
    inputRequestId: REQUEST_ID,
    note: "Use the second option.",
  });

  test("returns 204 after it takes the note", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id, the stop that the person saw and the note to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      continueWorkItem: async (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, { inputRequestId: REQUEST_ID, note: "Use the second option." }],
    ]);
  });

  test("takes an empty note", async () => {
    const body = JSON.stringify({ inputRequestId: REQUEST_ID, note: "" });

    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(204);
  });

  test("returns 404 for an unknown item", async () => {
    const useCases = fakeUseCases({
      continueWorkItem: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns the field errors of the note as 400", async () => {
    const useCases = fakeUseCases({
      continueWorkItem: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "too_long", max: 10_000 }],
      }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 400,
      body: { errors: [{ field: "note", code: "too_long", max: 10_000 }] },
    });
  });

  test.each(["not_continuable", "input_request_changed"] as const)(
    "returns 409 with the reason (%s)",
    async (reason) => {
      const useCases = fakeUseCases({
        continueWorkItem: async () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({
        status: 409,
        body: { error: "Conflict", reason },
      });
    },
  );

  test.each([
    ["no keys", "{}"],
    ["no note", JSON.stringify({ inputRequestId: REQUEST_ID })],
    ["no stop", JSON.stringify({ note: "x" })],
    [
      "a stop that is not an id",
      JSON.stringify({ inputRequestId: "request-1", note: "x" }),
    ],
    [
      "a note that is not a string",
      JSON.stringify({ inputRequestId: REQUEST_ID, note: 1 }),
    ],
    [
      "an extra key",
      JSON.stringify({ inputRequestId: REQUEST_ID, note: "x", force: true }),
    ],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/continue";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

// 状態を変える操作の経路。断られたときと、タスクがないときの、ユースケースの差し替え。4つ目は、断られたときに本文へ載る理由。
const ACTION_ROUTES: readonly [
  string,
  Partial<ApiUseCases>,
  Partial<ApiUseCases>,
  string,
][] = [
  [
    "pause",
    { pauseWorkItem: () => ({ ok: false, reason: "not_pausable" }) },
    { pauseWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_pausable",
  ],
  [
    "hold",
    { holdWorkItem: () => ({ ok: false, reason: "not_holdable" }) },
    { holdWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_holdable",
  ],
  [
    "release",
    { releaseWorkItem: () => ({ ok: false, reason: "not_releasable" }) },
    { releaseWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_releasable",
  ],
  [
    "resume",
    { resumeWorkItem: () => ({ ok: false, reason: "not_resumable" }) },
    { resumeWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_resumable",
  ],
  [
    "cancel",
    { cancelWorkItem: () => ({ ok: false, reason: "not_cancelable" }) },
    { cancelWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_cancelable",
  ],
  [
    "uncancel",
    { uncancelWorkItem: async () => ({ ok: false, reason: "not_undoable" }) },
    { uncancelWorkItem: async () => ({ ok: false, reason: "not_found" }) },
    "not_undoable",
  ],
];

describe.each(ACTION_ROUTES)(
  "POST /api/work-items/:id/%s",
  (path, refused, missing, reason) => {
    test("returns 204 after the action", async () => {
      expect(
        await statusOf(
          fakeUseCases(),
          `/api/work-items/${ID}/${path}`,
          restore(),
        ),
      ).toBe(204);
    });

    test("returns 409 when the use case refuses", async () => {
      expect(
        await send(
          fakeUseCases(refused),
          `/api/work-items/${ID}/${path}`,
          restore(),
        ),
      ).toEqual({ status: 409, body: { error: "Conflict", reason } });
    });

    test("returns 404 when the item is missing", async () => {
      expect(
        await send(
          fakeUseCases(missing),
          `/api/work-items/${ID}/${path}`,
          restore(),
        ),
      ).toEqual({ status: 404, body: { error: "Not Found" } });
    });

    test("returns 404 for an id that is not a UUID", async () => {
      expect(
        await send(
          fakeUseCases(),
          `/api/work-items/not-a-uuid/${path}`,
          restore(),
        ),
      ).toEqual({ status: 404, body: { error: "Not Found" } });
    });

    test("returns 400 for a body that is not an object", async () => {
      expect(
        await send(
          fakeUseCases(),
          `/api/work-items/${ID}/${path}`,
          restore("[]"),
        ),
      ).toEqual({
        status: 400,
        body: { errors: [{ field: "", code: "invalid_type" }] },
      });
    });
  },
);

test("passes the id to the pause use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    pauseWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/pause`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the hold use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    holdWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/hold`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the release use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    releaseWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/release`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the resume use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    resumeWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/resume`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the cancel use case as a person", async () => {
  const calls: [string, string][] = [];
  const useCases = fakeUseCases({
    cancelWorkItem: (id, entry) => {
      calls.push([id, entry]);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/cancel`, restore());

  expect(calls).toEqual([[ID, "human"]]);
});

test("passes the id to the uncancel use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    uncancelWorkItem: async (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/uncancel`, restore());

  expect(ids).toEqual([ID]);
});

describe("createApi", () => {
  test.each(["/api", "/api/unknown"])(
    "returns a JSON 404 for an unknown path (%s)",
    async (path) => {
      const result = await send(fakeUseCases(), path);

      expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
    },
  );

  describe("when a use case throws", () => {
    // サーバーはスタックトレースを console.error に出す。テスト出力に混ぜないよう黙らせる。
    let errorLog: Mock<typeof console.error>;

    beforeEach(() => {
      errorLog = spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      errorLog.mockRestore();
    });

    const throwing = fakeUseCases({
      listWorkItems: () => {
        throw new Error("SELECT secret FROM work_items");
      },
    });

    test("keeps the values of a failed query out of the log", async () => {
      await send(
        fakeUseCases({
          listWorkItems: () => {
            throw failedQuery();
          },
        }),
        "/api/work-items",
      );

      expect(String(errorLog.mock.calls[0]?.[1])).not.toContain("SECRET");
    });

    test("hides the details of an unexpected error", async () => {
      const result = await send(throwing, "/api/work-items");

      expect(result).toEqual({
        status: 500,
        body: { error: "Internal Server Error" },
      });
    });

    test("hands an unexpected error to the log that is given", async () => {
      const logged: unknown[][] = [];
      const app = createApi(throwing, {
        logError: (...args) => logged.push(args),
      });

      await app.request("/api/work-items", { headers: HOST });

      expect([logged, errorLog.mock.calls]).toEqual([
        [
          [
            "Unexpected error in the API:",
            new Error("SELECT secret FROM work_items"),
          ],
        ],
        [],
      ]);
    });

    test("logs an unexpected error once", async () => {
      await send(throwing, "/api/work-items");

      expect(errorLog).toHaveBeenCalledTimes(1);
    });
  });

  describe("when a use case throws an HTTP exception", () => {
    function throwingStatus(status: 409 | 306) {
      return fakeUseCases({
        listWorkItems: () => {
          throw new HTTPException(status, { message: "SELECT secret" });
        },
      });
    }

    // 306 は、hono が受け付ける状態のうち、node:http の STATUS_CODES に文言がない唯一の値。
    // 固定の文言（Request Failed）に落ちる経路を通すために使う。
    test.each<[409 | 306, string]>([
      [409, "Conflict"],
      [306, "Request Failed"],
    ])("keeps the status and a fixed message (%d)", async (status, message) => {
      const result = await send(throwingStatus(status), "/api/work-items");

      expect(result).toEqual({ status, body: { error: message } });
    });
  });

  test.each(["/api/work-items", "/api/unknown"])(
    "checks the request before routing (%s)",
    async (path) => {
      const result = await send(fakeUseCases(), path, {
        headers: { Host: "evil.test" },
      });

      expect(result).toEqual({ status: 403, body: { error: "Forbidden" } });
    },
  );
});

describe("GET /api/work-items/:id/runs/:runId/ci-files", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/ci-files`;

  test("returns the CI files of the held run", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 200,
      body: CI_FILE_LIST,
    });
  });

  test.each([
    ["not_found", 404],
    ["conflict", 409],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        listCiFiles: async () => ({ ok: false, reason }),
      });

      expect((await send(useCases, PATH)).status).toBe(status);
    },
  );

  test("returns 404 for a run ID that is not a UUID", async () => {
    expect(
      (await send(fakeUseCases(), `/api/work-items/${ID}/runs/run-1/ci-files`))
        .status,
    ).toBe(404);
  });
});

describe("GET /api/work-items/:id/runs/:runId/ci-files/content", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/ci-files/content?path=.github%2Fworkflows%2Fci.yml&head=${HELD_HEAD}`;

  test("returns the content before and after", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 200,
      body: { kind: "text", before: "on: push\n", after: "on: pull_request\n" },
    });
  });

  test("passes the path and the head the screen showed", async () => {
    const calls: Parameters<ApiUseCases["readCiFile"]>[] = [];
    const useCases = fakeUseCases({
      readCiFile: async (...call) => {
        calls.push(call);
        return { ok: true, value: { kind: "binary" } };
      },
    });

    await send(useCases, PATH);

    expect(calls).toEqual([
      [ID, RUN_ID, { path: ".github/workflows/ci.yml", head: HELD_HEAD }],
    ]);
  });

  test.each([
    ["not_found", 404],
    ["conflict", 409],
    ["not_listed", 400],
    ["too_large", 413],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        readCiFile: async () => ({ ok: false, reason }),
      });

      expect((await send(useCases, PATH)).status).toBe(status);
    },
  );

  test.each([
    ["no path", `?head=${HELD_HEAD}`],
    ["no head", "?path=a.yml"],
    ["a head that is not a commit", "?path=a.yml&head=main"],
  ])("returns 400 for a query of another shape (%s)", async (_case, query) => {
    expect(
      (
        await send(
          fakeUseCases(),
          `/api/work-items/${ID}/runs/${RUN_ID}/ci-files/content${query}`,
        )
      ).status,
    ).toBe(400);
  });
});

describe("GET /api/work-items/:id/sandbox", () => {
  const PATH = `/api/work-items/${ID}/sandbox`;

  test("returns the state of the sandbox of the latest run", async () => {
    const sandbox = {
      state: "running",
      usage: {
        memory: { used: 1, total: 2 },
        containers: [{ name: "db", state: "running", memoryBytes: 1 }],
        omittedContainers: 0,
      },
    } as const;
    const useCases = fakeUseCases({
      getRunSandbox: async (id) => (id === ID ? { sandbox } : undefined),
    });

    expect(await send(useCases, PATH)).toEqual({
      status: 200,
      body: { sandbox },
    });
  });

  test("returns 404 for an item that is gone", async () => {
    const useCases = fakeUseCases({ getRunSandbox: async () => undefined });

    expect((await send(useCases, PATH)).status).toBe(404);
  });

  test("returns 503 when the sandboxes cannot be listed", async () => {
    const useCases = fakeUseCases({ getRunSandbox: async () => "unreadable" });

    expect((await send(useCases, PATH)).status).toBe(503);
  });
});

describe("GET /api/work-items/:id/runs/:runId/log", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/log`;

  test("returns the work log of the run", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 200,
      body: WORK_LOG,
    });
  });

  test("passes the ids of the path to the use case", async () => {
    const calls: Parameters<ApiUseCases["readWorkLog"]>[] = [];
    const useCases = fakeUseCases({
      readWorkLog: async (...call) => {
        calls.push(call);
        return { ok: true, value: { entries: [], headCut: false } };
      },
    });

    await send(useCases, PATH);

    expect(calls).toEqual([[ID, RUN_ID]]);
  });

  test("returns 404 when the use case does not find the run", async () => {
    const useCases = fakeUseCases({
      readWorkLog: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH)).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 404 for a run ID that is not a UUID", async () => {
    expect(
      (await send(fakeUseCases(), `/api/work-items/${ID}/runs/run-1/log`))
        .status,
    ).toBe(404);
  });
});

const IMAGE_ID = "0192ce07-0000-7000-8000-0000000000a1";

describe("/api/work-items/:id/images/:imageId", () => {
  const PATH = `/api/work-items/${ID}/images/${IMAGE_ID}`;

  test("returns the bytes with the type of the content, and forbids to guess or keep them", async () => {
    const response = await createApi(
      fakeUseCases({
        readWorkItemImage: (...ids) =>
          ids.join() === `${ID},${IMAGE_ID}`
            ? { mediaType: "image/webp", data: new Uint8Array([1, 2]) }
            : undefined,
      }),
    ).request(PATH, { headers: HOST });

    expect([
      response.status,
      await response.bytes(),
      response.headers.get("Content-Type"),
      response.headers.get("X-Content-Type-Options"),
      response.headers.get("Cache-Control"),
    ]).toEqual([
      200,
      new Uint8Array([1, 2]),
      "image/webp",
      "nosniff",
      "no-store",
    ]);
  });

  test("returns 404 when there is no such image", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 204 when the image was taken out", async () => {
    const calls: string[][] = [];
    const response = await createApi(
      fakeUseCases({
        removeWorkItemImage: (...ids) => {
          calls.push(ids);
          return { ok: true };
        },
      }),
    ).request(PATH, { method: "DELETE", headers: HOST });

    expect([response.status, calls]).toEqual([204, [[ID, IMAGE_ID]]]);
  });

  test("returns 404 when there is no such image to take out", async () => {
    const response = await createApi(
      fakeUseCases({
        removeWorkItemImage: () => ({ ok: false, reason: "not_found" }),
      }),
    ).request(PATH, { method: "DELETE", headers: HOST });

    expect(response.status).toBe(404);
  });
});

describe("POST /api/work-items/with-images", () => {
  type Call = Parameters<ApiUseCases["addWorkItemWithImages"]>;

  function setUp(
    result: ReturnType<ApiUseCases["addWorkItemWithImages"]> = {
      ok: true,
      value: { id: ID },
    },
  ) {
    const calls: Call[] = [];
    const useCases = fakeUseCases({
      addWorkItemWithImages: (...call) => {
        calls.push(call);
        return result;
      },
    });
    const request = async (parts: readonly [string, string | File][]) => {
      const body = new FormData();
      // `append` の型は、文字列とファイルを、別の呼び方で受ける。
      for (const [name, value] of parts) {
        if (typeof value === "string") body.append(name, value);
        else body.append(name, value);
      }
      const response = await createApi(useCases).request(
        "/api/work-items/with-images",
        { method: "POST", headers: HOST, body },
      );
      const answered: unknown = await response.json();
      return { status: response.status, body: answered };
    };
    return { request, calls };
  }

  const ITEM = JSON.stringify({ title: "See it", kind: "feature" });
  const image = (byte: number) => new File([new Uint8Array([byte])], "a.png");

  test("adds the item with the images in the order of the parts", async () => {
    const { request, calls } = setUp();

    const response = await request([
      ["image", image(2)],
      ["item", ITEM],
      ["image", image(1)],
    ]);

    expect([response, calls]).toEqual([
      { status: 201, body: { id: ID } },
      [
        [
          {
            title: "See it",
            kind: "feature",
            description: "",
            productId: null,
            repository: null,
          },
          [new Uint8Array([2]), new Uint8Array([1])],
          { source: "ui" },
        ],
      ],
    ]);
  });

  test("adds the item on hold with one image", async () => {
    const { request, calls } = setUp();

    await request([
      ["item", JSON.stringify({ title: "a", kind: "bug", hold: true })],
      ["image", image(1)],
    ]);

    expect(calls.map(([, images, entry]) => [images.length, entry])).toEqual([
      [1, { source: "ui", status: "on_hold" }],
    ]);
  });

  test("returns the images that are refused", async () => {
    const errors = [
      { field: "images", index: 0, code: "too_large", max: 5 },
    ] as const;
    const { request } = setUp({ ok: false, errors });

    expect(
      await request([
        ["item", ITEM],
        ["image", image(1)],
      ]),
    ).toEqual({ status: 400, body: { errors } });
  });

  test.each<[string, [string, string | File][], string]>([
    ["no image", [["item", ITEM]], "images"],
    [
      "text as an image",
      [
        ["item", ITEM],
        ["image", "x"],
      ],
      "images",
    ],
    ["no item", [["image", image(1)]], "item"],
    [
      "an item that is not JSON",
      [
        ["item", "{"],
        ["image", image(1)],
      ],
      "item",
    ],
    [
      "an item without a kind",
      [
        ["item", JSON.stringify({ title: "a" })],
        ["image", image(1)],
      ],
      "kind",
    ],
    [
      "an item that is larger than a request without images",
      [
        [
          "item",
          JSON.stringify({
            title: "a",
            kind: "bug",
            description: "x".repeat(524_288),
          }),
        ],
        ["image", image(1)],
      ],
      "item",
    ],
    [
      "an item that is over the limit in bytes but not in characters",
      [
        [
          "item",
          JSON.stringify({
            title: "a",
            kind: "bug",
            description: "あ".repeat(200_000),
          }),
        ],
        ["image", image(1)],
      ],
      "item",
    ],
  ])("refuses a malformed body (%s)", async (_case, parts, field) => {
    const { request, calls } = setUp();

    expect([await request(parts), calls]).toEqual([
      { status: 400, body: { errors: [{ field, code: "invalid_type" }] } },
      [],
    ]);
  });

  test("answers 400 when the body cannot be read as multipart", async () => {
    const response = await createApi(fakeUseCases({})).request(
      "/api/work-items/with-images",
      {
        method: "POST",
        headers: { ...HOST, "Content-Type": "multipart/form-data; boundary=x" },
        body: "broken",
      },
    );

    expect([response.status, await response.json()]).toEqual([
      400,
      { errors: [{ field: "", code: "invalid_type" }] },
    ]);
  });
});

describe("GET /api/work-items/:id/runs/:runId/recording", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/recording`;

  function request(useCases: ApiUseCases, method = "GET") {
    return createApi(useCases).request(PATH, { method, headers: HOST });
  }

  test("returns the video as it is", async () => {
    const response = await request(
      fakeUseCases({ readRecording: async () => new Blob(["video"]).stream() }),
    );

    expect([response.status, await response.text()]).toEqual([200, "video"]);
  });

  test("fixes the type and forbids the browser to guess another one", async () => {
    const { headers } = await request(
      fakeUseCases({ readRecording: async () => new Blob(["<p>"]).stream() }),
    );

    expect([
      headers.get("Content-Type"),
      headers.get("X-Content-Type-Options"),
    ]).toEqual(["video/webm", "nosniff"]);
  });

  test("passes the ids of the path to the use case", async () => {
    const calls: Parameters<ApiUseCases["readRecording"]>[] = [];

    await request(
      fakeUseCases({
        readRecording: async (...call) => {
          calls.push(call);
          return undefined;
        },
      }),
    );

    expect(calls).toEqual([[ID, RUN_ID]]);
  });

  test("closes the video that a HEAD request does not read", async () => {
    let canceled = 0;
    const video = new ReadableStream<Uint8Array>({
      cancel: () => {
        canceled += 1;
      },
    });

    const response = await request(
      fakeUseCases({ readRecording: async () => video }),
      "HEAD",
    );

    expect([response.status, canceled]).toEqual([200, 1]);
  });

  test("returns 404 when the run has no recording", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 404 for a run ID that is not a UUID", async () => {
    expect(
      (await send(fakeUseCases(), `/api/work-items/${ID}/runs/run-1/recording`))
        .status,
    ).toBe(404);
  });
});

describe("GET /api/work-items/:id/runs/:runId/screenshots", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/screenshots`;

  test("returns the image with a fixed type, and leaves no copy in the browser", async () => {
    const calls: Parameters<ApiUseCases["readScreenshot"]>[] = [];

    const response = await createApi(
      fakeUseCases({
        readScreenshot: async (...call) => {
          calls.push(call);
          return new TextEncoder().encode("<p>");
        },
      }),
    ).request(`${PATH}/6/narrow`, { headers: HOST });

    expect([
      response.status,
      await response.text(),
      response.headers.get("Content-Type"),
      response.headers.get("X-Content-Type-Options"),
      response.headers.get("Cache-Control"),
      calls,
    ]).toEqual([
      200,
      "<p>",
      "image/png",
      "nosniff",
      "no-store",
      [[ID, RUN_ID, 6, "narrow"]],
    ]);
  });

  test.each([
    "0/wide",
    "7/wide",
    "01/wide",
    "1.5/wide",
    "x/wide",
    "1/tall",
    "1/wide.png",
  ])("answers 404 for %s without a read", async (path) => {
    let reads = 0;
    const useCases = fakeUseCases({
      readScreenshot: async () => {
        reads += 1;
        return new Uint8Array();
      },
    });

    const { status } = await send(useCases, `${PATH}/${path}`);

    expect([status, reads]).toEqual([404, 0]);
  });

  test("answers 404 when there is no image", async () => {
    expect(await send(fakeUseCases(), `${PATH}/1/wide`)).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns the mockup as a string in JSON", async () => {
    const response = await createApi(
      fakeUseCases({ readScreenshotMockup: () => ({ html: "<p>Hi</p>" }) }),
    ).request(`${PATH}/mockup`, { headers: HOST });

    expect([
      response.headers.get("Content-Type"),
      await response.json(),
    ]).toEqual(["application/json", { html: "<p>Hi</p>" }]);
  });

  test("answers 404 when the mockup is gone", async () => {
    expect(await send(fakeUseCases(), `${PATH}/mockup`)).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });
});

describe("POST /api/work-items/:id/leftover-issue", () => {
  const PATH = `/api/work-items/${ID}/leftover-issue`;
  const CLOSE = JSON.stringify({ action: "close" });

  test.each(["close", "keep"] as const)(
    "passes the choice to the use case and returns 204 (%s)",
    async (action) => {
      const calls: unknown[] = [];
      const useCases = fakeUseCases({
        decideLeftoverIssue: (...args) => {
          calls.push(args);
          return { ok: true };
        },
      });

      const status = await statusOf(
        useCases,
        PATH,
        post(JSON.stringify({ action })),
      );

      expect([status, calls]).toEqual([204, [[ID, action]]]);
    },
  );

  test("returns 404 for an unknown item", async () => {
    const useCases = fakeUseCases({
      decideLeftoverIssue: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(CLOSE))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each(["issue_not_decidable", "issue_in_other_repository"] as const)(
    "returns 409 with the reason (%s)",
    async (reason) => {
      const useCases = fakeUseCases({
        decideLeftoverIssue: () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(CLOSE))).toEqual({
        status: 409,
        body: { error: "Conflict", reason },
      });
    },
  );

  test.each([
    ["no keys", {}],
    ["an unknown choice", { action: "reopen" }],
    ["an extra key", { action: "close", reason: "done" }],
  ])("returns 400 for a body with %s", async (_case, body) => {
    expect(
      await statusOf(fakeUseCases(), PATH, post(JSON.stringify(body))),
    ).toBe(400);
  });
});

describe("POST /api/work-items/:id/complete-no-change", () => {
  const PATH = `/api/work-items/${ID}/complete-no-change`;
  const REQUEST_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03e";
  const BODY = JSON.stringify({
    inputRequestId: REQUEST_ID,
    closeIssue: false,
  });

  test("returns 204 after it completes the item", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id and the stop that the person saw to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      completeNoChange: async (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, { inputRequestId: REQUEST_ID, closeIssue: false }],
    ]);
  });

  test("passes the choice to close the Issue to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      completeNoChange: async (_id, input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      PATH,
      post(JSON.stringify({ inputRequestId: REQUEST_ID, closeIssue: true })),
    );

    expect(calls).toEqual([{ inputRequestId: REQUEST_ID, closeIssue: true }]);
  });

  test("returns 404 for an unknown item", async () => {
    const useCases = fakeUseCases({
      completeNoChange: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    "not_completable",
    "input_request_changed",
    "work_changed",
  ] as const)("returns 409 with the reason (%s)", async (reason) => {
    const useCases = fakeUseCases({
      completeNoChange: async () => ({ ok: false, reason }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 409,
      body: { error: "Conflict", reason },
    });
  });

  test.each([
    ["no keys", "{}"],
    [
      "a stop that is not an id",
      JSON.stringify({ inputRequestId: "request-1", closeIssue: false }),
    ],
    [
      "no choice to close the Issue",
      JSON.stringify({ inputRequestId: REQUEST_ID }),
    ],
    [
      "a choice that is not a boolean",
      JSON.stringify({ inputRequestId: REQUEST_ID, closeIssue: "yes" }),
    ],
    [
      "an extra key",
      JSON.stringify({
        inputRequestId: REQUEST_ID,
        closeIssue: false,
        note: "x",
      }),
    ],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/complete-no-change";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/runs/:runId/push-approval", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/push-approval`;
  const BODY = JSON.stringify({ head: HELD_HEAD });

  test("approves the push", async () => {
    expect(await send(fakeUseCases(), PATH, post(BODY))).toEqual({
      status: 200,
      body: {},
    });
  });

  test("passes the head the screen showed", async () => {
    const calls: Parameters<ApiUseCases["approvePush"]>[] = [];
    const useCases = fakeUseCases({
      approvePush: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await send(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, RUN_ID, { head: HELD_HEAD }]]);
  });

  test.each([
    ["not_found", 404],
    ["conflict", 409],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        approvePush: async () => ({ ok: false, reason }),
      });

      expect((await send(useCases, PATH, post(BODY))).status).toBe(status);
    },
  );

  test.each([
    ["no head", "{}"],
    ["an extra field", JSON.stringify({ head: HELD_HEAD, force: true })],
    ["an empty head", JSON.stringify({ head: "" })],
    ["a head that is not a commit", JSON.stringify({ head: "main" })],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });
});

describe.each(["requirements", "design"] as const)(
  "POST /api/work-items/:id/runs/:runId/%s-approval",
  (document) => {
    const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/${document}-approval`;
    const DIGEST = "d".repeat(64);
    const BODY = JSON.stringify({ digest: DIGEST });

    test("approves the design", async () => {
      expect(await send(fakeUseCases(), PATH, post(BODY))).toEqual({
        status: 200,
        body: {},
      });
    });

    test("passes the digest of the design that the screen showed", async () => {
      const calls: Parameters<ApiUseCases["approveGateDocument"]>[] = [];
      const useCases = fakeUseCases({
        approveGateDocument: async (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });

      await send(useCases, PATH, post(BODY));

      expect(calls).toEqual([[document, ID, RUN_ID, { digest: DIGEST }]]);
    });

    test.each([
      ["not_found", 404],
      ["conflict", 409],
    ] as const)(
      "returns the status of a refusal (%s)",
      async (reason, status) => {
        const useCases = fakeUseCases({
          approveGateDocument: async () => ({ ok: false, reason }),
        });

        expect((await send(useCases, PATH, post(BODY))).status).toBe(status);
      },
    );

    test.each([
      ["no digest", "{}"],
      ["an extra field", JSON.stringify({ digest: DIGEST, force: true })],
      ["an empty digest", JSON.stringify({ digest: "" })],
      ["a digest that is not a SHA-256", JSON.stringify({ digest: "main" })],
      ["a digest in capitals", JSON.stringify({ digest: "D".repeat(64) })],
    ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
      expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
    });
  },
);

describe("POST /api/work-items/:id/runs/:runId/mockup-redo", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/mockup-redo`;
  const PLACE = {
    number: 4,
    label: "Search",
    heading: null,
    tag: "button",
    nth: 1,
    html: "<button>Search</button>",
  };
  const INPUT = {
    digest: "d".repeat(64),
    note: "Move the box.",
    places: [PLACE],
  };
  const BODY = JSON.stringify(INPUT);

  test.each([[INPUT.places], [[]]])(
    "passes the digest, the note, and the places to the use case",
    async (places) => {
      const calls: Parameters<ApiUseCases["redoMockup"]>[] = [];
      const useCases = fakeUseCases({
        redoMockup: async (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });
      const input = { ...INPUT, places };

      const answer = await send(useCases, PATH, post(JSON.stringify(input)));

      expect([answer.status, calls]).toEqual([200, [[ID, RUN_ID, input]]]);
    },
  );

  test("returns 404 for an item that is gone", async () => {
    const useCases = fakeUseCases({
      redoMockup: async () => ({ ok: false, reason: "not_found" }),
    });

    expect((await send(useCases, PATH, post(BODY))).status).toBe(404);
  });

  test.each(["conflict", "worktree_missing", "mockup_unaffordable"] as const)(
    "returns 409 with the reason %s",
    async (reason) => {
      const useCases = fakeUseCases({
        redoMockup: async () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({
        status: 409,
        body: { error: "Conflict", reason },
      });
    },
  );

  test("returns 400 with the errors of the note", async () => {
    const useCases = fakeUseCases({
      redoMockup: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "required" }],
      }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 400,
      body: { errors: [{ field: "note", code: "required" }] },
    });
  });

  test("takes places at their limits, counted by characters", async () => {
    const places = [1, 2, 3, 4, 5].map((number) => ({
      ...PLACE,
      number,
      label: "😀".repeat(120),
      heading: "a".repeat(120),
      html: "a".repeat(300),
    }));

    expect(
      await statusOf(
        fakeUseCases(),
        PATH,
        post(JSON.stringify({ ...INPUT, places })),
      ),
    ).toBe(200);
  });

  test.each<[string, object]>([
    ["no places", { digest: INPUT.digest, note: "x" }],
    ["another digest", { ...INPUT, digest: "main" }],
    ["an extra field", { ...INPUT, force: true }],
    [
      "too many places",
      {
        ...INPUT,
        places: [1, 2, 3, 4, 5, 6].map((number) => ({ ...PLACE, number })),
      },
    ],
    ["two places of one number", { ...INPUT, places: [PLACE, PLACE] }],
    ...Object.entries({
      number: 0,
      nth: 1.5,
      label: "a".repeat(121),
      heading: "a".repeat(121),
      html: "a".repeat(301),
      tag: "p onclick",
      extra: 1,
    }).map(([field, value]): [string, object] => [
      `a place with a wrong ${field}`,
      { ...INPUT, places: [{ ...PLACE, [field]: value }] },
    ]),
  ])("returns 400 for a body with %s", async (_case, body) => {
    expect(
      await statusOf(fakeUseCases(), PATH, post(JSON.stringify(body))),
    ).toBe(400);
  });
});

describe("the digest of the requirements in an approval", () => {
  const BODY = JSON.stringify({
    digest: "d".repeat(64),
    requirementsDigest: "c".repeat(64),
  });
  const pathOf = (document: string) =>
    `/api/work-items/${ID}/runs/${RUN_ID}/${document}-approval`;

  test("passes it to the approval of the design", async () => {
    const calls: Parameters<ApiUseCases["approveGateDocument"]>[] = [];
    const useCases = fakeUseCases({
      approveGateDocument: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await send(useCases, pathOf("design"), post(BODY));

    expect(calls).toEqual([
      [
        "design",
        ID,
        RUN_ID,
        { digest: "d".repeat(64), requirementsDigest: "c".repeat(64) },
      ],
    ]);
  });

  test("is refused by the approval of the requirements", async () => {
    expect(
      await statusOf(fakeUseCases(), pathOf("requirements"), post(BODY)),
    ).toBe(400);
  });

  test("comes with the answers of the person", async () => {
    const answers: unknown[] = [];
    const useCases = fakeUseCases({
      approveGateDocument: async (_document, _id, _runId, input) => {
        answers.push(input.answers);
        return { ok: true };
      },
    });
    const sent = [{ question: 0, answer: "MIT" }];

    await send(
      useCases,
      pathOf("design"),
      post(JSON.stringify({ digest: "d".repeat(64), answers: sent })),
    );

    expect(answers).toEqual([sent]);
  });

  test.each([
    ["an answer that is too long", { question: 0, answer: "a".repeat(501) }],
    ["an answer to no question", { question: -1, answer: "a" }],
  ])("is refused with %s", async (_case, answer) => {
    const body = JSON.stringify({ digest: "d".repeat(64), answers: [answer] });

    expect(await statusOf(fakeUseCases(), pathOf("design"), post(body))).toBe(
      400,
    );
  });

  test("is refused when it is not a SHA-256", async () => {
    const body = JSON.stringify({
      digest: "d".repeat(64),
      requirementsDigest: "main",
    });

    expect(await statusOf(fakeUseCases(), pathOf("design"), post(body))).toBe(
      400,
    );
  });
});

describe.each(["requirements", "design"] as const)(
  "POST /api/work-items/:id/runs/:runId/%s-redo",
  (document) => {
    const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/${document}-redo`;
    const DIGEST = "d".repeat(64);
    const BODY = JSON.stringify({ digest: DIGEST, note: "Keep the API" });

    test("passes the digest and the note to the use case", async () => {
      const calls: Parameters<ApiUseCases["redoGateDocument"]>[] = [];
      const useCases = fakeUseCases({
        redoGateDocument: async (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });

      await send(useCases, PATH, post(BODY));

      expect(calls).toEqual([
        [document, ID, RUN_ID, { digest: DIGEST, note: "Keep the API" }],
      ]);
    });

    test("returns 404 for an item that is gone", async () => {
      const useCases = fakeUseCases({
        redoGateDocument: async () => ({ ok: false, reason: "not_found" }),
      });

      expect((await send(useCases, PATH, post(BODY))).status).toBe(404);
    });

    test.each(["conflict", "worktree_missing"] as const)(
      "returns 409 with the reason %s",
      async (reason) => {
        const useCases = fakeUseCases({
          redoGateDocument: async () => ({ ok: false, reason }),
        });

        expect(await send(useCases, PATH, post(BODY))).toEqual({
          status: 409,
          body: { error: "Conflict", reason },
        });
      },
    );

    test("returns 409 with the reason that names the document when the limits are too low", async () => {
      const useCases = fakeUseCases({
        redoGateDocument: async () => ({ ok: false, reason: "unaffordable" }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({
        status: 409,
        body: { error: "Conflict", reason: `${document}_unaffordable` },
      });
    });

    test("returns 400 with the errors of the note", async () => {
      const useCases = fakeUseCases({
        redoGateDocument: async () => ({
          ok: false,
          reason: "invalid",
          errors: [{ field: "note", code: "required" }],
        }),
      });

      expect(await send(useCases, PATH, post(BODY))).toEqual({
        status: 400,
        body: { errors: [{ field: "note", code: "required" }] },
      });
    });

    test.each([
      ["no note", JSON.stringify({ digest: DIGEST })],
      ["no digest", JSON.stringify({ note: "x" })],
      [
        "an extra field",
        JSON.stringify({ digest: DIGEST, note: "x", force: 1 }),
      ],
      [
        "a digest that is not a SHA-256",
        JSON.stringify({ digest: "main", note: "x" }),
      ],
    ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
      expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
    });
  },
);

describe("PATCH /api/work-items/:id/runs/:runId", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}`;

  test("returns 204 after recording", async () => {
    const status = await statusOf(
      fakeUseCases(),
      PATH,
      patch(JSON.stringify({ closeReason: "approach" })),
    );

    expect(status).toBe(204);
  });

  test("passes the ids and the reason to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      recordCloseReason: (id, runId, input) => {
        calls.push([id, runId, input]);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      PATH,
      patch(JSON.stringify({ closeReason: "too_big" })),
    );

    expect(calls).toEqual([[ID, RUN_ID, { closeReason: "too_big" }]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["conflict", 409, { error: "Conflict", reason: "conflict" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        recordCloseReason: () => ({ ok: false, reason }),
      });

      const result = await send(
        useCases,
        PATH,
        patch(JSON.stringify({ closeReason: "approach" })),
      );

      expect(result).toEqual({ status, body });
    },
  );

  test.each([
    ["an unknown reason", { closeReason: "nope" }],
    ["no reason", {}],
    ["the old key", { reason: "approach" }],
    ["an extra key", { closeReason: "approach", note: "x" }],
  ])("rejects a body of the wrong shape (%s)", async (_case, body) => {
    const status = await statusOf(
      fakeUseCases(),
      PATH,
      patch(JSON.stringify(body)),
    );

    expect(status).toBe(400);
  });

  test("returns 404 for a run id that is not a UUID", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/runs/not-a-uuid`,
      patch(JSON.stringify({ closeReason: "approach" })),
    );

    expect(status).toBe(404);
  });
});

describe("POST /api/work-items/:id/change-request", () => {
  const PATH = `/api/work-items/${ID}/change-request`;
  const BODY = JSON.stringify({ content: "Fix the title." });

  test("returns 204 after queuing", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the id and the content to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      requestChanges: (id, input) => {
        calls.push([id, input]);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, { content: "Fix the title." }]]);
  });

  test("returns 404 for an unknown item", async () => {
    const useCases = fakeUseCases({
      requestChanges: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns the field errors of the content as 400", async () => {
    const useCases = fakeUseCases({
      requestChanges: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "content", code: "required" }],
      }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 400,
      body: { errors: [{ field: "content", code: "required" }] },
    });
  });

  test.each([
    "not_change_requestable",
    "setup_not_change_requestable",
    "change_request_full",
  ] as const)("returns 409 with the reason (%s)", async (reason) => {
    const useCases = fakeUseCases({
      requestChanges: () => ({ ok: false, reason }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 409,
      body: { error: "Conflict", reason },
    });
  });

  test.each([
    ["no content", "{}"],
    ["a content that is not a string", JSON.stringify({ content: 1 })],
    ["an extra key", JSON.stringify({ content: "x", source: "agent" })],
    [
      "the kind of an entry",
      JSON.stringify({ content: "x", kind: "conflict" }),
    ],
    [
      "the kind of an entry that only the factory queues",
      JSON.stringify({ content: "x", kind: "auto_conflict" }),
    ],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/change-request";

    expect(await statusOf(fakeUseCases(), path, post(BODY))).toBe(404);
  });
});

describe("POST /api/work-items/:id/conflict-resolution", () => {
  const PATH = `/api/work-items/${ID}/conflict-resolution`;

  test("returns 204 after queuing", async () => {
    expect(await statusOf(fakeUseCases(), PATH, restore())).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      requestConflictResolution: (id) => {
        calls.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, restore());

    expect(calls).toEqual([ID]);
  });

  test("returns 404 for an unknown item", async () => {
    const useCases = fakeUseCases({
      requestConflictResolution: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, restore())).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    "not_conflicting",
    "not_change_requestable",
    "setup_not_change_requestable",
    "change_request_full",
  ] as const)("returns 409 with the reason (%s)", async (reason) => {
    const useCases = fakeUseCases({
      requestConflictResolution: () => ({ ok: false, reason }),
    });

    expect(await send(useCases, PATH, restore())).toEqual({
      status: 409,
      body: { error: "Conflict", reason },
    });
  });

  test("returns 400 for a body that is not an object", async () => {
    expect(await statusOf(fakeUseCases(), PATH, restore("[]"))).toBe(400);
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const path = "/api/work-items/not-a-uuid/conflict-resolution";

    expect(await statusOf(fakeUseCases(), path, restore())).toBe(404);
  });
});

describe("DELETE /api/work-items/:id/change-request", () => {
  const PATH = `/api/work-items/${ID}/change-request`;

  test("returns 204 after withdrawing", async () => {
    expect(await statusOf(fakeUseCases(), PATH, remove())).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      withdrawChangeRequest: (id) => {
        calls.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, remove());

    expect(calls).toEqual([ID]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    [
      "not_withdrawable",
      409,
      { error: "Conflict", reason: "not_withdrawable" },
    ],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        withdrawChangeRequest: () => ({ ok: false, reason }),
      });

      expect(await send(useCases, PATH, remove())).toEqual({ status, body });
    },
  );
});

describe("GET /api/work-items/:id with a change request", () => {
  test("returns the queued request with an ISO time, and what the pull request waits for", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "in_review",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: {
          reason: "review_queued",
          cause: "ci_running",
          actor: "factory",
        },
        runningFix: { reviewMayFollow: true },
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
        issue: null,
        pullRequest: null,
        changeRequest: {
          entries: [
            {
              id: "entry-1",
              kind: "screen",
              github: null,
              body: "Fix the title.",
              reply: null,
            },
          ],
          requestedAt: UPDATED_AT,
          willStart: true,
          wait: { cause: "usage_limited", actor: "factory" },
          outlook: {
            neverStarts: false,
            mayBecomeFindings: true,
            keepsFindingsWaiting: false,
            reviewMayFollow: true,
          },
          askedWait: { cause: "repository_busy", actor: "factory" },
        },
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      status: 200,
      body: {
        pullRequestWait: {
          reason: "review_queued",
          cause: "ci_running",
          actor: "factory",
        },
        runningFix: { reviewMayFollow: true },
        changeRequest: {
          entries: [
            {
              id: "entry-1",
              kind: "screen",
              github: null,
              body: "Fix the title.",
              reply: null,
            },
          ],
          requestedAt: "2026-12-01T10:30:00.456Z",
          willStart: true,
          wait: { cause: "usage_limited", actor: "factory" },
          outlook: {
            neverStarts: false,
            mayBecomeFindings: true,
            keepsFindingsWaiting: false,
            reviewMayFollow: true,
          },
          askedWait: { cause: "repository_busy", actor: "factory" },
        },
      },
    });
  });
});

describe("GET /api/work-items/:id with a GitHub entry", () => {
  const ORIGIN: GithubEntryOrigin = {
    nodeId: "PRRC_1",
    databaseId: 11,
    threadNodeId: "PRRT_1",
    path: "src/a.ts",
    line: null,
    originalLine: 12,
    startLine: 10,
    diffHunk: "@@ -1 +1 @@",
    commitOid: "abc",
    outdated: true,
    inForeignThread: false,
    commentedAt: UPDATED_AT,
  };

  function detailWithEntry(github: GithubEntryOrigin = ORIGIN) {
    return fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "in_review",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: {
          entries: [
            {
              id: "entry-1",
              kind: "review_comment",
              github,
              body: "Rename it.",
              reply: null,
            },
          ],
          requestedAt: UPDATED_AT,
          willStart: true,
          wait: null,
          outlook: {
            neverStarts: false,
            mayBecomeFindings: false,
            keepsFindingsWaiting: false,
            reviewMayFollow: true,
          },
          askedWait: null,
        },
      }),
    });
  }

  test("returns the place of the comment as one text", async () => {
    const result = await send(detailWithEntry(), `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      body: {
        changeRequest: {
          entries: [{ github: { location: "src/a.ts:10-12", outdated: true } }],
        },
      },
    });
  });

  test("returns no place for a comment that has no file", async () => {
    const result = await send(
      detailWithEntry({ ...ORIGIN, path: null }),
      `/api/work-items/${ID}`,
    );

    expect(result).toMatchObject({
      body: {
        changeRequest: { entries: [{ github: { location: null } }] },
      },
    });
  });

  test("does not return the numbers of the lines or the path on their own", async () => {
    const result = await send(detailWithEntry(), `/api/work-items/${ID}`);

    expect(JSON.stringify(result.body)).not.toContain("originalLine");
  });

  test("does not return the IDs and the diff of the comment", async () => {
    const result = await send(detailWithEntry(), `/api/work-items/${ID}`);

    expect(JSON.stringify(result.body)).not.toContain("PRRC_1");
  });
});

describe("GET /api/work-items/:id with a finding of a review", () => {
  function detailWithFinding(
    finding: { path: string | null; line: number | null } = {
      path: "src/a.ts",
      line: 12,
    },
  ) {
    return fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "in_review",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        configIssues: null,
        extensionIssues: null,
        canceledMidRun: false,
        patternJudgementPending: false,
        inputRequest: null,
        commentIntake: null,
        commentIntakeResumesAtMs: null,
        confirmRunId: null,
        splitParent: false,
        split: null,
        parent: null,
        siblingBlocks: null,
        children: [],
        childrenProgress: null,
        pullRequestConflicting: false,
        ciRepairs: [],
        openPointCount: 0,
        cancelReason: null,
        rereviewPending: null,
        relabelKept: false,
        findingFixWait: null,
        continuationWait: null,
        factoryWait: null,
        pullRequestWait: null,
        runningFix: null,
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
        issue: null,
        pullRequest: null,
        changeRequest: {
          entries: [
            {
              id: "entry-1",
              kind: "review_finding",
              github: null,
              finding: {
                reviewRunId: "run-review",
                index: 0,
                reviewedHeadSha: SHA,
                label: "imo",
                depth: null,
                aspect: null,
                title: "Reads twice",
                ...finding,
              },
              body: "The second read can be stale.",
              reply: null,
            },
          ],
          requestedAt: UPDATED_AT,
          willStart: true,
          wait: null,
          outlook: {
            neverStarts: false,
            mayBecomeFindings: false,
            keepsFindingsWaiting: false,
            reviewMayFollow: true,
          },
          askedWait: null,
        },
      }),
    });
  }

  test("returns the place, the weight and the title of the finding", async () => {
    const result = await send(detailWithFinding(), `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      body: {
        changeRequest: {
          entries: [
            {
              kind: "review_finding",
              github: null,
              finding: {
                location: "src/a.ts:12",
                label: "imo",
                title: "Reads twice",
                status: null,
              },
            },
          ],
        },
      },
    });
  });

  test("returns no place for a finding of the whole pull request", async () => {
    const result = await send(
      detailWithFinding({ path: null, line: null }),
      `/api/work-items/${ID}`,
    );

    expect(result).toMatchObject({
      body: {
        changeRequest: { entries: [{ finding: { location: null } }] },
      },
    });
  });

  test("does not return the run of the review or the reviewed commit", async () => {
    const result = await send(detailWithFinding(), `/api/work-items/${ID}`);

    expect([
      JSON.stringify(result.body).includes("run-review"),
      JSON.stringify(result.body).includes(SHA),
    ]).toEqual([false, false]);
  });
});

describe("GET /api/work-items/:id/runs with the decision of a hand-off", () => {
  test("returns the outcome and the count of findings", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          handoff: {
            outcome: "handed_off",
            findingCount: 3,
            decidedAt: FINISHED_AT,
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      body: {
        items: [{ handoff: { outcome: "handed_off", findingCount: 3 } }],
      },
    });
  });

  test("does not return the time of the decision", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          handoff: {
            outcome: "handed_off",
            findingCount: 3,
            decidedAt: FINISHED_AT,
          },
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(JSON.stringify(result.body)).not.toContain("decidedAt");
  });
});

describe("GET /api/work-items/:id/runs with the state of the findings", () => {
  test("returns the state of each finding and the reply of a declined or answered one", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          findingFixes: [
            { index: 0, status: "fixed" },
            { index: 1, status: "declined", reply: "Not needed." },
            { index: 2, status: "answered", reply: "It is on purpose." },
          ],
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toMatchObject({
      body: {
        items: [
          {
            findingFixes: [
              { index: 0, status: "fixed" },
              { index: 1, status: "declined", reply: "Not needed." },
              { index: 2, status: "answered", reply: "It is on purpose." },
            ],
          },
        ],
      },
    });
  });
});

describe("GET /api/work-items/:id/runs with the re-review after a fix", () => {
  async function fixRereviewOf(fixRereview: ListedRun["fixRereview"]) {
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, fixRereview }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    return result.body;
  }

  test("returns nothing for a run without a state", async () => {
    expect(await fixRereviewOf(null)).toMatchObject({
      items: [{ fixRereview: null }],
    });
  });

  test("says that the re-review waits, with the pull request review on", async () => {
    expect(
      await fixRereviewOf({ kind: "pending", reviewOn: true, waiting: null }),
    ).toMatchObject({
      items: [
        {
          fixRereview: { outcome: "pending", reviewOff: false, waiting: null },
        },
      ],
    });
  });

  test("says why the re-review waits when the reason is known", async () => {
    expect(
      await fixRereviewOf({
        kind: "pending",
        reviewOn: true,
        waiting: "state_unreadable",
      }),
    ).toMatchObject({
      items: [
        { fixRereview: { outcome: "pending", waiting: "state_unreadable" } },
      ],
    });
  });

  test("says that the re-review waits, with the pull request review off", async () => {
    expect(
      await fixRereviewOf({ kind: "pending", reviewOn: false, waiting: null }),
    ).toMatchObject({
      items: [{ fixRereview: { outcome: "pending", reviewOff: true } }],
    });
  });

  test("returns what was decided", async () => {
    expect(
      await fixRereviewOf({ kind: "decided", outcome: "head_moved" }),
    ).toMatchObject({
      items: [{ fixRereview: { outcome: "head_moved", reviewOff: false } }],
    });
  });
});

describe("GET /api/metrics", () => {
  test("returns the numbers of the period", async () => {
    const result = await send(fakeUseCases(), "/api/metrics");

    expect(result).toEqual({ status: 200, body: METRICS });
  });

  test.each([
    ["no dates", "", { since: null, until: null }],
    [
      "both dates",
      "?since=2026-12-01&until=2026-12-06",
      {
        since: new Date("2026-11-30T15:00:00.000Z"),
        until: new Date("2026-12-06T15:00:00.000Z"),
      },
    ],
    [
      "a single day",
      "?since=2026-12-06&until=2026-12-06",
      {
        since: new Date("2026-12-05T15:00:00.000Z"),
        until: new Date("2026-12-06T15:00:00.000Z"),
      },
    ],
  ])("reads the dates in JST (%s)", async (_case, query, expected) => {
    const periods: MetricsPeriod[] = [];
    const useCases = fakeUseCases({
      getMetrics: (period) => {
        periods.push(period);
        return METRICS;
      },
    });

    await send(useCases, `/api/metrics${query}`);

    expect(periods).toEqual([expected]);
  });

  test.each([
    ["a date of the wrong shape", "?since=2026/12/01", "since"],
    ["a day that does not exist", "?until=2026-02-30", "until"],
    ["a start after the end", "?since=2026-12-07&until=2026-12-06", "until"],
  ])("rejects a bad period (%s)", async (_case, query, field) => {
    const result = await send(fakeUseCases(), `/api/metrics${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });
});

describe("GET /api/metrics/series", () => {
  test("returns the buckets with the numbers of each", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/metrics/series?since=2026-12-06&by=day",
    );

    expect(result).toEqual({
      status: 200,
      body: {
        by: "day",
        buckets: [
          {
            since: "2026-12-06",
            until: "2026-12-06",
            metrics: toSeriesMetrics(METRICS),
          },
        ],
      },
    });
  });

  test.each<[string, string, MetricsSeriesInput]>([
    [
      "an omitted end",
      "?since=2026-12-01&by=week",
      { since: "2026-12-01", until: undefined, by: "week" },
    ],
    [
      "both days",
      "?since=2026-12-01&until=2026-12-06&by=day",
      { since: "2026-12-01", until: "2026-12-06", by: "day" },
    ],
  ])("hands the query to the use case (%s)", async (_case, query, expected) => {
    const inputs: MetricsSeriesInput[] = [];
    const useCases = fakeUseCases({
      getMetricsSeries: (input) => {
        inputs.push(input);
        return { ok: true, value: { by: input.by, buckets: [] } };
      },
    });

    await send(useCases, `/api/metrics/series${query}`);

    expect(inputs).toEqual([expected]);
  });

  test.each([
    ["no start", "?by=day", "since"],
    ["no unit", "?since=2026-12-01", "by"],
    ["a unit that is not offered", "?since=2026-12-01&by=month", "by"],
    ["a start of the wrong shape", "?since=2026/12/01&by=day", "since"],
    [
      "an end that does not exist",
      "?since=2026-01-01&until=2026-02-30&by=day",
      "until",
    ],
    [
      "a start after the end",
      "?since=2026-12-07&until=2026-12-06&by=day",
      "until",
    ],
  ])("rejects a bad query (%s)", async (_case, query, field) => {
    const result = await send(fakeUseCases(), `/api/metrics/series${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });

  test.each([
    [
      "too many buckets",
      "too_many_buckets",
      { field: "since", code: "too_many_buckets", max: 100 },
    ],
    [
      "a start after today",
      "since_after_until",
      { field: "until", code: "invalid_type" },
    ],
  ] as const)(
    "rejects what the use case refuses (%s)",
    async (_case, reason, error) => {
      const useCases = fakeUseCases({
        getMetricsSeries: () => ({ ok: false, reason }),
      });

      const result = await send(
        useCases,
        "/api/metrics/series?since=2026-12-01&by=day",
      );

      expect(result).toEqual({ status: 400, body: { errors: [error] } });
    },
  );
});

describe("GET /api/repeated-failures", () => {
  test("returns the failures that repeat, with the times as ISO strings", async () => {
    const result = await send(fakeUseCases(), "/api/repeated-failures");

    expect(result).toEqual({
      status: 200,
      body: {
        threshold: 3,
        groups: [
          {
            repository: "acme/web",
            failureKind: "checks_failed",
            failedCheck: "lint",
            runCount: 3,
            workItemCount: 2,
            lastFailedAt: "2026-12-03T01:00:00.000Z",
            claudeCodeVersions: ["2.1.348", "2.1.349"],
            evidence: [
              {
                workItemId: ID,
                runId: "run-3",
                attempt: 2,
                startedAt: "2026-12-03T00:00:00.000Z",
              },
            ],
          },
        ],
      },
    });
  });

  test.each([
    ["no dates", "", { since: null, until: null }],
    [
      "both dates",
      "?since=2026-12-01&until=2026-12-06",
      {
        since: new Date("2026-11-30T15:00:00.000Z"),
        until: new Date("2026-12-06T15:00:00.000Z"),
      },
    ],
  ])("reads the dates in JST (%s)", async (_case, query, expected) => {
    const periods: MetricsPeriod[] = [];
    const useCases = fakeUseCases({
      getRepeatedFailures: (period) => {
        periods.push(period);
        return REPEATED_FAILURES;
      },
    });

    await send(useCases, `/api/repeated-failures${query}`);

    expect(periods).toEqual([expected]);
  });

  test.each([
    ["a date of the wrong shape", "?since=2026/12/01", "since"],
    ["a day that does not exist", "?until=2026-02-30", "until"],
    ["a start after the end", "?since=2026-12-07&until=2026-12-06", "until"],
  ])("rejects a bad period (%s)", async (_case, query, field) => {
    const result = await send(fakeUseCases(), `/api/repeated-failures${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });

  test.each([
    ["no version", "", undefined],
    ["a version", "?claudeCodeVersion=2.1.348", "2.1.348"],
    [
      "a version with a plus sign",
      "?claudeCodeVersion=1.0.0%2Bbuild",
      "1.0.0+build",
    ],
  ])("reads the Claude Code version (%s)", async (_case, query, expected) => {
    const filters: (RepeatedFailuresFilter | undefined)[] = [];
    const useCases = fakeUseCases({
      getRepeatedFailures: (_period, filter) => {
        filters.push(filter);
        return REPEATED_FAILURES;
      },
    });

    await send(useCases, `/api/repeated-failures${query}`);

    expect(filters).toEqual([{ claudeCodeVersion: expected }]);
  });

  test.each([
    ["an empty version", "?claudeCodeVersion="],
    ["a version with a space", "?claudeCodeVersion=2.1%20348"],
    ["a version with a control character", "?claudeCodeVersion=2.1%1B[2J"],
    ["a version that is too long", `?claudeCodeVersion=${"9".repeat(41)}`],
  ])("rejects a bad Claude Code version (%s)", async (_case, query) => {
    const result = await send(fakeUseCases(), `/api/repeated-failures${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "claudeCodeVersion", code: "invalid_type" }] },
    });
  });
});

describe("GET /api/work-items/leftover-issues", () => {
  test("returns the items whose Issue stayed after the merge", async () => {
    const leftover = {
      state: "open",
      closable: true,
      omissions: {
        kind: "listed",
        parts: [{ part: "Sorting", reason: "Too big", decidedBy: "agent" }],
      },
      pullRequestUrl: "https://github.com/acme/blog/pull/31",
    } as const;

    const result = await send(
      fakeUseCases({
        listLeftoverIssues: () => [
          {
            workItemId: "item-1",
            workItemNumber: 12,
            title: "Add search",
            productId: "product-1",
            mergedAt: new Date("2026-12-20T00:00:00.000Z"),
            issue: {
              id: "I_1",
              repository: "acme/blog",
              repositoryId: "R_1",
              number: 7,
              url: "https://github.com/acme/blog/issues/7",
            },
            leftover,
          },
        ],
      }),
      "/api/work-items/leftover-issues",
    );

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: "item-1",
            number: 12,
            title: "Add search",
            productId: "product-1",
            mergedAt: "2026-12-20T00:00:00.000Z",
            issue: {
              repository: "acme/blog",
              number: 7,
              url: "https://github.com/acme/blog/issues/7",
            },
            issueLeftover: leftover,
          },
        ],
      },
    });
  });
});

describe("GET /api/audit-proposals", () => {
  test("returns the audits and the proposals, with the times as ISO strings", async () => {
    const result = await send(fakeUseCases(), "/api/audit-proposals");

    expect(result).toEqual({
      status: 200,
      body: {
        audits: { total: 4, clean: 1, found: 2, unreadable: 0 },
        proposals: [
          {
            number: 3,
            title: "Show the diff to the review",
            stage: "レビュー",
            treatment: "open",
            count: 2,
            severity: "moderate",
            firstAt: "2026-12-01T01:00:00.000Z",
            lastAt: "2026-12-03T01:00:00.000Z",
            evidence: [
              {
                workItemId: "audit-41",
                workItemNumber: 41,
                pullRequest: "acme/web#7",
                severity: "moderate",
                fixTarget: "ファクトリーの仕組み",
                at: "2026-12-03T01:00:00.000Z",
              },
            ],
            workItem: { id: "item-90", number: 90, status: "todo" },
            recurrences: 0,
          },
        ],
      },
    });
  });

  test.each([
    ["no dates", "", { since: null, until: null }],
    [
      "both dates",
      "?since=2026-12-01&until=2026-12-06",
      {
        since: new Date("2026-11-30T15:00:00.000Z"),
        until: new Date("2026-12-06T15:00:00.000Z"),
      },
    ],
  ])("reads the dates in JST (%s)", async (_case, query, expected) => {
    const periods: MetricsPeriod[] = [];
    const useCases = fakeUseCases({
      getAuditProposals: (period) => {
        periods.push(period);
        return AUDIT_PROPOSALS;
      },
    });

    await send(useCases, `/api/audit-proposals${query}`);

    expect(periods).toEqual([expected]);
  });

  test.each([
    ["a date of the wrong shape", "?since=2026/12/01", "since"],
    ["a day that does not exist", "?until=2026-02-30", "until"],
    ["a start after the end", "?since=2026-12-07&until=2026-12-06", "until"],
  ])("rejects a bad period (%s)", async (_case, query, field) => {
    const result = await send(fakeUseCases(), `/api/audit-proposals${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });
});

describe("GET /api/audit-proposals/:number", () => {
  test("returns the proposal with the text of its findings, with the times as ISO strings", async () => {
    const result = await send(fakeUseCases(), "/api/audit-proposals/3");

    expect(result).toEqual({
      status: 200,
      body: {
        number: 3,
        title: "Show the diff to the review",
        stage: "レビュー",
        treatment: "accepted",
        count: 2,
        severity: "moderate",
        workItem: {
          id: "item-90",
          number: 90,
          status: "done",
          finishedAt: "2026-12-02T01:00:00.000Z",
        },
        recurrences: 1,
        findings: [
          {
            workItemId: "audit-41",
            workItemNumber: 41,
            pullRequest: "acme/web#7",
            severity: "moderate",
            at: "2026-12-03T01:00:00.000Z",
            text: { title: "The diff is missing", body: "Nobody read it." },
          },
          {
            workItemId: "audit-40",
            workItemNumber: 40,
            pullRequest: null,
            severity: "minor",
            at: "2026-12-01T01:00:00.000Z",
            text: null,
          },
        ],
      },
    });
  });

  test.each([
    ["no item", null, null],
    [
      "an item that is not finished",
      { id: "item-90", number: 90, status: "todo", finishedAt: null },
      { id: "item-90", number: 90, status: "todo", finishedAt: null },
    ],
  ] as const)(
    "returns a proposal with %s",
    async (_case, workItem, expected) => {
      const useCases = fakeUseCases({
        getAuditProposal: () => ({ ...AUDIT_PROPOSAL, workItem }),
      });

      const result = await send(useCases, "/api/audit-proposals/3");

      expect(result.body).toMatchObject({ workItem: expected });
    },
  );

  test("passes the number to the use case", async () => {
    const numbers: number[] = [];
    const useCases = fakeUseCases({
      getAuditProposal: (number) => {
        numbers.push(number);
        return AUDIT_PROPOSAL;
      },
    });

    await send(useCases, "/api/audit-proposals/12");

    expect(numbers).toEqual([12]);
  });

  test("returns 404 for a proposal that does not exist", async () => {
    const useCases = fakeUseCases({ getAuditProposal: () => undefined });

    const result = await send(useCases, "/api/audit-proposals/9");

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for a number that is not a proposal number", async () => {
    const result = await send(fakeUseCases(), "/api/audit-proposals/03");

    expect(result.status).toBe(404);
  });
});

describe("GET /api/audit-proposals/:number/draft", () => {
  test("returns the title and the description of the draft", async () => {
    const result = await send(fakeUseCases(), "/api/audit-proposals/3/draft");

    expect(result).toEqual({
      status: 200,
      body: { title: "Show the diff to the review", description: "Body" },
    });
  });

  test("passes the number to the use case", async () => {
    const numbers: number[] = [];
    const useCases = fakeUseCases({
      getAuditProposalDraft: (number) => {
        numbers.push(number);
        return { ok: true, value: { title: "T", description: "D" } };
      },
    });

    await send(useCases, "/api/audit-proposals/12/draft");

    expect(numbers).toEqual([12]);
  });

  test("returns 404 for a proposal that does not exist", async () => {
    const useCases = fakeUseCases({
      getAuditProposalDraft: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(useCases, "/api/audit-proposals/9/draft");

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for a number that is not a proposal number", async () => {
    const result = await send(fakeUseCases(), "/api/audit-proposals/03/draft");

    expect(result.status).toBe(404);
  });
});

describe("GET /api/audit-defects", () => {
  test("lists the defects without the evidence", async () => {
    expect(await send(fakeUseCases(), "/api/audit-defects")).toEqual({
      status: 200,
      body: {
        defects: [
          {
            number: 5,
            severity: "moderate",
            treatment: "open",
            title: "Saving twice loses the text",
            at: "2026-12-03T01:00:00.000Z",
            audit: { id: "audit-41", number: 41 },
            pullRequest: "acme/web#7",
            product: { id: "product-a", name: "Blog" },
            repository: "acme/web",
            workItem: null,
          },
        ],
      },
    });
  });
});

describe("GET /api/audit-defects/:number", () => {
  test("returns the defect with the evidence", async () => {
    expect(await send(fakeUseCases(), "/api/audit-defects/5")).toMatchObject({
      status: 200,
      body: { body: "Press save twice.", references: ["src/a.ts:3"] },
    });
  });

  test("returns the added task and no product when it is gone", async () => {
    const workItem = { id: "item-94", number: 94, status: "todo" } as const;
    const useCases = fakeUseCases({
      getAuditDefect: () => ({ ...AUDIT_DEFECT, product: null, workItem }),
    });

    expect(await send(useCases, "/api/audit-defects/5")).toMatchObject({
      body: { product: null, workItem },
    });
  });

  test("returns 404 for a defect that does not exist", async () => {
    const useCases = fakeUseCases({ getAuditDefect: () => undefined });

    expect(await send(useCases, "/api/audit-defects/9")).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });
});

describe("PATCH /api/audit-defects/:number", () => {
  type SetInput = Parameters<ApiUseCases["setAuditDefectTreatment"]>;

  function choose(
    useCases: ApiUseCases,
    body: unknown = { treatment: "accepted" },
  ) {
    return send(useCases, "/api/audit-defects/5", patch(JSON.stringify(body)));
  }

  test("returns 204 after a change without a task", async () => {
    expect(
      await statusOf(
        fakeUseCases(),
        "/api/audit-defects/5",
        patch(JSON.stringify({ treatment: "dismissed" })),
      ),
    ).toBe(204);
  });

  test("passes the number and the treatment to the use case", async () => {
    const calls: SetInput[] = [];
    const useCases = fakeUseCases({
      setAuditDefectTreatment: (...input) => {
        calls.push(input);
        return { ok: true, workItem: { id: "item-94", number: 94 } };
      },
    });

    await choose(useCases);

    expect(calls).toEqual([[5, "accepted"]]);
  });

  test("returns 200 with the added task", async () => {
    const workItem = { id: "item-94", number: 94 };
    const useCases = fakeUseCases({
      setAuditDefectTreatment: () => ({ ok: true, workItem }),
    });

    expect(await choose(useCases)).toEqual({ status: 200, body: { workItem } });
  });

  test("returns 400 with the field errors when the task breaks a rule", async () => {
    const errors = [{ field: "repository", code: "invalid_value" }] as const;
    const useCases = fakeUseCases({
      setAuditDefectTreatment: () => ({ ok: false, reason: "invalid", errors }),
    });

    expect(await choose(useCases)).toEqual({
      status: 400,
      body: { errors: [{ field: "repository", code: "invalid_value" }] },
    });
  });

  test("returns 404 for a defect that does not exist", async () => {
    const useCases = fakeUseCases({
      setAuditDefectTreatment: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await choose(useCases)).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    ["an unknown treatment", { treatment: "done" }],
    ["an extra field", { treatment: "open", source: "cli" }],
  ])("returns 400 for %s", async (_case, body) => {
    expect((await choose(fakeUseCases(), body)).status).toBe(400);
  });
});

describe("PATCH /api/audit-proposals/:number", () => {
  type SetInput = Parameters<ApiUseCases["setAuditProposalTreatment"]>;

  test("returns 204 after a change", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/audit-proposals/3",
      patch(JSON.stringify({ treatment: "accepted" })),
    );

    expect(status).toBe(204);
  });

  test("passes the number and the treatment to the use case", async () => {
    const calls: SetInput[] = [];
    const useCases = fakeUseCases({
      setAuditProposalTreatment: (...input) => {
        calls.push(input);
        return { ok: true, workItem: undefined };
      },
    });

    await statusOf(
      useCases,
      "/api/audit-proposals/12",
      patch(JSON.stringify({ treatment: "dismissed" })),
    );

    expect(calls).toEqual([[12, "dismissed", { source: "ui" }]]);
  });

  test("passes the entry cli when the body says so", async () => {
    const calls: SetInput[] = [];
    const useCases = fakeUseCases({
      setAuditProposalTreatment: (...input) => {
        calls.push(input);
        return { ok: true, workItem: undefined };
      },
    });

    await statusOf(
      useCases,
      "/api/audit-proposals/12",
      patch(JSON.stringify({ treatment: "accepted", source: "cli" })),
    );

    expect(calls).toEqual([[12, "accepted", { source: "cli" }]]);
  });

  test("returns 200 with the made work item", async () => {
    const useCases = fakeUseCases({
      setAuditProposalTreatment: () => ({
        ok: true,
        workItem: { id: "item-94", number: 94 },
      }),
    });

    const result = await send(
      useCases,
      "/api/audit-proposals/3",
      patch(JSON.stringify({ treatment: "accepted" })),
    );

    expect(result).toEqual({
      status: 200,
      body: { workItem: { id: "item-94", number: 94 } },
    });
  });

  test("returns 400 with the field errors when the made item breaks a rule", async () => {
    const useCases = fakeUseCases({
      setAuditProposalTreatment: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "title", code: "required" }],
      }),
    });

    const result = await send(
      useCases,
      "/api/audit-proposals/3",
      patch(JSON.stringify({ treatment: "accepted" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "title", code: "required" }] },
    });
  });

  test("returns 404 for a proposal that does not exist", async () => {
    const useCases = fakeUseCases({
      setAuditProposalTreatment: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      "/api/audit-proposals/9",
      patch(JSON.stringify({ treatment: "open" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test.each([
    ["zero", "0"],
    ["a leading zero", "03"],
    ["a sign", "-3"],
    ["a decimal", "1.5"],
    ["letters", "abc"],
    ["more digits than a number can hold exactly", "9007199254740993"],
  ])("returns 404 for %s as the number", async (_case, number) => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/audit-proposals/${number}`,
      patch(JSON.stringify({ treatment: "open" })),
    );

    expect(status).toBe(404);
  });

  test.each([
    ["a word that is not a treatment", { treatment: "later" }],
    ["no treatment", {}],
    ["a number", { treatment: 1 }],
    ["an extra field", { treatment: "open", title: "x" }],
    ["the entry mcp", { treatment: "open", source: "mcp" }],
  ])("returns 400 for %s", async (_case, body) => {
    const result = await send(
      fakeUseCases(),
      "/api/audit-proposals/3",
      patch(JSON.stringify(body)),
    );

    expect(result.status).toBe(400);
  });

  test("does not call the use case for a bad body", async () => {
    const calls: SetInput[] = [];
    const useCases = fakeUseCases({
      setAuditProposalTreatment: (...input) => {
        calls.push(input);
        return { ok: true, workItem: undefined };
      },
    });

    await statusOf(
      useCases,
      "/api/audit-proposals/3",
      patch(JSON.stringify({ treatment: "later" })),
    );

    expect(calls).toEqual([]);
  });
});

describe("GET /api/setting-changes", () => {
  test("returns the changes with the time as an ISO string", async () => {
    const result = await send(fakeUseCases(), "/api/setting-changes");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: 2,
            scope: "factory",
            targetId: null,
            targetLabel: null,
            key: "autoRun",
            before: true,
            after: false,
            changedAt: "2026-12-10T01:00:00.000Z",
            actor: "human",
            entry: "mcp",
          },
        ],
        hasMore: true,
      },
    });
  });

  test.each([
    ["no query", "", { period: { since: null, until: null }, limit: 50 }],
    [
      "both dates and a limit",
      "?since=2026-12-01&until=2026-12-06&limit=1000",
      {
        period: {
          since: new Date("2026-11-30T15:00:00.000Z"),
          until: new Date("2026-12-06T15:00:00.000Z"),
        },
        limit: 1000,
      },
    ],
  ])(
    "reads the period in JST and the limit (%s)",
    async (_case, query, expected) => {
      const queries: SettingChangeListQuery[] = [];
      const useCases = fakeUseCases({
        listSettingChanges: (asked) => {
          queries.push(asked);
          return SETTING_CHANGES;
        },
      });

      await send(useCases, `/api/setting-changes${query}`);

      expect(queries).toEqual([expected]);
    },
  );

  test.each([
    ["a date of the wrong shape", "?since=2026/12/01", "since"],
    ["a day that does not exist", "?until=2026-02-30", "until"],
    ["a start after the end", "?since=2026-12-07&until=2026-12-06", "until"],
    ["a limit of zero", "?limit=0", "limit"],
    ["a limit above the ceiling", "?limit=1001", "limit"],
    ["a limit that is not a whole number", "?limit=1.5", "limit"],
    ["a limit that is not a number", "?limit=many", "limit"],
  ])("rejects a bad query (%s)", async (_case, query, field) => {
    const result = await send(fakeUseCases(), `/api/setting-changes${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });
});

describe("PUT /api/factory/hold", () => {
  function put(body: string): Init {
    return {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  test("passes the seconds to the use case", async () => {
    const seconds: number[] = [];
    const useCases = fakeUseCases({
      setFactoryHold: (value) => {
        seconds.push(value);
        return 0;
      },
    });

    await statusOf(useCases, "/api/factory/hold", put('{"seconds":90}'));

    expect(seconds).toEqual([90]);
  });

  test("returns 200 with the end of the hold", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/factory/hold",
      put('{"seconds":90}'),
    );

    expect(result).toEqual({
      status: 200,
      body: { until: "2026-12-18T09:01:30.000Z" },
    });
  });

  test("does not read the state of the factory", async () => {
    let reads = 0;
    const useCases = fakeUseCases({
      getFactory: async () => {
        reads += 1;
        return fakeUseCases().getFactory();
      },
    });

    await statusOf(useCases, "/api/factory/hold", put('{"seconds":90}'));

    expect(reads).toBe(0);
  });

  test.each([10, 600])(
    "accepts %i seconds, the edge of the range",
    async (seconds) => {
      const status = await statusOf(
        fakeUseCases(),
        "/api/factory/hold",
        put(JSON.stringify({ seconds })),
      );

      expect(status).toBe(200);
    },
  );

  test.each([
    ["below the range", '{"seconds":9}'],
    ["above the range", '{"seconds":601}'],
    ["not an integer", '{"seconds":10.5}'],
    ["a string", '{"seconds":"60"}'],
    ["null", '{"seconds":null}'],
    ["missing", "{}"],
  ])("returns 400 for seconds that are %s", async (_case, body) => {
    const result = await send(fakeUseCases(), "/api/factory/hold", put(body));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "seconds", code: "invalid_type" }] },
    });
  });

  test("does not call the use case for a body that is refused", async () => {
    const seconds: number[] = [];
    const useCases = fakeUseCases({
      setFactoryHold: (value) => {
        seconds.push(value);
        return 0;
      },
    });

    await statusOf(useCases, "/api/factory/hold", put('{"seconds":9}'));

    expect(seconds).toEqual([]);
  });

  test("returns 400 for a body that is not JSON", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/hold",
      put("not json"),
    );

    expect(status).toBe(400);
  });
});

describe("DELETE /api/factory/hold", () => {
  test("returns 204", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/hold",
      remove(),
    );

    expect(status).toBe(204);
  });

  test("calls the use case", async () => {
    let cleared = 0;
    const useCases = fakeUseCases({
      clearFactoryHold: () => {
        cleared += 1;
      },
    });

    await statusOf(useCases, "/api/factory/hold", remove());

    expect(cleared).toBe(1);
  });

  test("returns 204 again when nothing is held", async () => {
    const useCases = fakeUseCases();
    await statusOf(useCases, "/api/factory/hold", remove());

    expect(await statusOf(useCases, "/api/factory/hold", remove())).toBe(204);
  });
});

describe("POST /api/github-intake", () => {
  test("asks to read now and returns the state of the reads", async () => {
    let asked = 0;
    const useCases = fakeUseCases({
      readGithubNow: () => {
        asked += 1;
        return {
          issues: {
            enabled: true,
            reading: true,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
          pullRequests: {
            enabled: false,
            reading: false,
            held: false,
            lastReadAt: new Date("2026-12-18T09:00:00.000Z"),
            failed: true,
            failures: [
              { target: "repository", name: "acme/blog", reason: "gh_network" },
            ],
          },
        };
      },
    });

    const result = await send(useCases, "/api/github-intake", post("{}"));

    expect(asked).toBe(1);
    expect(result).toEqual({
      status: 200,
      body: {
        issues: {
          enabled: true,
          reading: true,
          held: false,
          lastReadAt: null,
          failed: false,
          failures: [],
        },
        pullRequests: {
          enabled: false,
          reading: false,
          held: false,
          lastReadAt: "2026-12-18T09:00:00.000Z",
          failed: true,
          failures: [
            { target: "repository", name: "acme/blog", reason: "gh_network" },
          ],
        },
      },
    });
  });
});

describe("POST /api/factory/update", () => {
  test("returns 200 with the state of the reserved update", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/factory/update",
      post("{}"),
    );

    expect(result).toEqual({
      status: 200,
      body: { kind: "waiting", tag: "v0.22.0" },
    });
  });

  test("returns 409 with the reason when the update cannot be reserved", async () => {
    const useCases = fakeUseCases({
      reserveUpdate: async () => ({ ok: false, reason: "not_updatable" }),
    });

    const result = await send(useCases, "/api/factory/update", post("{}"));

    expect(result).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "not_updatable" },
    });
  });

  test("passes nothing to the use case, not a version, a path or a hurry", async () => {
    const calls: unknown[][] = [];
    const useCases = fakeUseCases({
      reserveUpdate: async (...args) => {
        calls.push(args);
        return { ok: true, view: { kind: "waiting", tag: "v0.22.0" } };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/update",
      post('{"tag":"v0.1.0","path":"/tmp/x","now":true}'),
    );

    expect(calls).toEqual([[]]);
  });

  test("returns 400 for a body that is not JSON", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/update",
      post("not json"),
    );

    expect(status).toBe(400);
  });

  test("returns 415 for a body that is not sent as JSON", async () => {
    const status = await statusOf(fakeUseCases(), "/api/factory/update", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
    });

    expect(status).toBe(415);
  });

  test("returns 403 for a request from another site", async () => {
    const status = await statusOf(fakeUseCases(), "/api/factory/update", {
      ...post("{}"),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://evil.example",
      },
    });

    expect(status).toBe(403);
  });

  test("returns 403 for a host that is not this machine", async () => {
    const response = await createApi(fakeUseCases()).request(
      "/api/factory/update",
      {
        ...post("{}"),
        headers: {
          "Content-Type": "application/json",
          Host: "factory.example",
        },
      },
    );

    expect(response.status).toBe(403);
  });
});

describe("DELETE /api/factory/update", () => {
  test("returns 204 when the reservation was cancelled", async () => {
    expect(
      await statusOf(fakeUseCases(), "/api/factory/update", remove()),
    ).toBe(204);
  });

  test("returns 409 with the reason when the update has started", async () => {
    const useCases = fakeUseCases({
      cancelUpdate: () => ({ ok: false, reason: "update_started" }),
    });

    const result = await send(useCases, "/api/factory/update", remove());

    expect(result).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "update_started" },
    });
  });

  test("returns 403 for a request from another site", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/update",
      remove({ Origin: "http://evil.example" }),
    );

    expect(status).toBe(403);
  });
});

describe("GET /api/factory about the hold and the in-flight state", () => {
  test("returns inFlight as it is", async () => {
    const useCases = fakeUseCases({
      getFactory: async () => ({
        ...(await fakeUseCases().getFactory()),
        inFlight: true,
      }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result.body).toMatchObject({ inFlight: true });
  });

  test("returns no hold when nothing is held", async () => {
    const result = await send(fakeUseCases(), "/api/factory");

    expect(result.body).toMatchObject({ hold: null });
  });

  test("returns the end of the hold as a time", async () => {
    const useCases = fakeUseCases({
      getFactory: async () => ({
        ...(await fakeUseCases().getFactory()),
        holdUntilMs: Date.parse("2026-12-18T09:01:30.000Z"),
      }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result.body).toMatchObject({
      hold: { until: "2026-12-18T09:01:30.000Z" },
    });
  });
});

describe("the count of the requests that change the state", () => {
  let errorLog: Mock<typeof console.error>;

  beforeEach(() => {
    errorLog = spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorLog.mockRestore();
  });

  // 要求を処理している間に数えた値を、使い捨てのユースケースから記録する。
  async function countDuring(path: string, init: Init, throws = false) {
    const work = createInFlightWork();
    const seen: number[] = [];
    const useCases = fakeUseCases({
      pauseWorkItem: () => {
        seen.push(work.count());
        if (throws) throw new Error("the use case broke");
        return { ok: true };
      },
      getFactory: async () => {
        seen.push(work.count());
        return fakeUseCases().getFactory();
      },
    });
    const response = await createApi(useCases, { inFlight: work }).request(
      path,
      { ...init, headers: { ...HOST, ...init.headers } },
    );
    await response.arrayBuffer();
    return { seen, work };
  }

  test("counts a request that changes the state while it is handled", async () => {
    const { seen } = await countDuring(
      `/api/work-items/${ID}/pause`,
      post("{}"),
    );

    expect(seen).toEqual([1]);
  });

  test("does not count a request that only reads", async () => {
    const { seen } = await countDuring("/api/factory", {});

    expect(seen).toEqual([0]);
  });

  test("counts nothing after the request was answered", async () => {
    const { work } = await countDuring(
      `/api/work-items/${ID}/pause`,
      post("{}"),
    );

    expect(work.count()).toBe(0);
  });

  test("counts nothing after a request that threw", async () => {
    const { work } = await countDuring(
      `/api/work-items/${ID}/pause`,
      post("{}"),
      true,
    );

    expect(work.count()).toBe(0);
  });

  test("does not count a request that the guard refused", async () => {
    const { seen } = await countDuring(`/api/work-items/${ID}/pause`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
    });

    expect(seen).toEqual([]);
  });
});

describe("POST /api/away", () => {
  test("returns the away with ISO times", async () => {
    const useCases = fakeUseCases({ startAway: () => AWAY_VIEW });

    const result = await send(useCases, "/api/away", post("{}"));

    expect(result).toEqual({
      status: 200,
      body: {
        id: AWAY_VIEW.id,
        startedAt: "2026-12-20T00:00:00.000Z",
        turnsOffAutoRun: true,
        counts: { turns: 1, progress: 2 },
      },
    });
  });

  test("refuses a body that is not JSON", async () => {
    const result = await send(fakeUseCases(), "/api/away", post("not json"));

    expect(result.status).toBe(400);
  });
});

describe("POST /api/away/return", () => {
  test("passes the id of the away to the use case", async () => {
    let received = "";
    const useCases = fakeUseCases({
      returnFromAway: (id) => {
        received = id;
        return { ok: true, summary: AWAY_SUMMARY };
      },
    });

    await send(
      useCases,
      "/api/away/return",
      post(JSON.stringify({ id: AWAY_VIEW.id })),
    );

    expect(received).toBe(AWAY_VIEW.id);
  });

  test("returns the summary with the rows of the items", async () => {
    const useCases = fakeUseCases({
      returnFromAway: () => ({ ok: true, summary: AWAY_SUMMARY }),
    });

    const result = await send(
      useCases,
      "/api/away/return",
      post(JSON.stringify({ id: AWAY_VIEW.id })),
    );

    expect(result).toEqual({
      status: 200,
      body: {
        id: AWAY_VIEW.id,
        startedAt: "2026-12-20T00:00:00.000Z",
        endedAt: "2026-12-20T02:00:00.000Z",
        turns: [
          {
            workItemId: "0194a1b2-0000-7000-8000-000000000010",
            number: 5,
            title: "Show the stock",
            kind: "feature",
            status: "in_review",
            productName: "Store",
            pullRequest: {
              number: 214,
              url: "https://github.com/acme/store/pull/214",
            },
            changeSummary: {
              fileCount: 8,
              addedLines: 412,
              deletedLines: 96,
              binaryFileCount: 0,
              productionLines: null,
              flags: [
                { kind: "migrations", count: 1, label: "マイグレーション" },
              ],
            },
            contradicted: true,
            failureKind: null,
            pauseReason: null,
            postMergeProblem: "ci_failed",
            splitParent: false,
            at: "2026-12-20T01:00:00.000Z",
          },
        ],
        progress: [],
        notices: [
          { kind: "limit", limitedMs: 60_000 },
          { kind: "update", from: "v0.31.0", to: "v0.32.0" },
          { kind: "defect", count: 1 },
          { kind: "proposal", count: 2 },
          {
            kind: "scheduled_checks",
            counts: [{ outcome: "passed", count: 3 }],
          },
        ],
        work: { workMs: 120_000, costUsd: 1.5 },
        transitions: 4,
      },
    });
  });

  test("answers 404 for an id of no away", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/away/return",
      post(JSON.stringify({ id: AWAY_VIEW.id })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("refuses an id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/away/return",
      post(JSON.stringify({ id: "away-1" })),
    );

    expect(result.status).toBe(400);
  });

  test("refuses a body without an id", async () => {
    const result = await send(fakeUseCases(), "/api/away/return", post("{}"));

    expect(result.status).toBe(400);
  });
});

describe("GET /api/away/last", () => {
  test("returns null when no away has ended", async () => {
    const result = await send(fakeUseCases(), "/api/away/last");

    expect(result).toEqual({ status: 200, body: null });
  });

  test("returns the last summary", async () => {
    const useCases = fakeUseCases({ getLastAway: () => AWAY_SUMMARY });

    const result = await send(useCases, "/api/away/last");

    expect(result.body).toMatchObject({ id: AWAY_VIEW.id, transitions: 4 });
  });
});

describe("GET /api/docker", () => {
  test("returns the preparation and the VMs", async () => {
    const result = await send(fakeUseCases(), "/api/docker");

    expect(result).toEqual({ status: 200, body: DOCKER_OVERVIEW });
  });
});

describe("GET /api/data-location", () => {
  test("returns the places, the size of the database and the free bytes", async () => {
    const result = await send(fakeUseCases(), "/api/data-location");

    expect(result).toEqual({ status: 200, body: DATA_LOCATION });
  });

  test("returns null for the path of a database in memory", async () => {
    const useCases = fakeUseCases({
      getDataLocation: async () => ({
        ...DATA_LOCATION,
        database: { path: null, bytes: null },
      }),
    });

    const result = await send(useCases, "/api/data-location");

    expect(result.body).toMatchObject({
      database: { path: null, bytes: null },
    });
  });

  test("returns null for the free bytes that could not be read", async () => {
    const useCases = fakeUseCases({
      getDataLocation: async () => ({ ...DATA_LOCATION, freeBytes: null }),
    });

    const result = await send(useCases, "/api/data-location");

    expect(result.body).toMatchObject({ freeBytes: null });
  });

  test("leaves out a field that the response does not name", async () => {
    const useCases = fakeUseCases({
      getDataLocation: async () => ({
        ...DATA_LOCATION,
        database: { ...DATA_LOCATION.database, extra: "x" },
      }),
    });

    const result = await send(useCases, "/api/data-location");

    expect(result.body).toEqual(DATA_LOCATION);
  });
});

describe("GET /api/data-location/usage", () => {
  test("returns the bytes of the workspace", async () => {
    const result = await send(fakeUseCases(), "/api/data-location/usage");

    expect(result).toEqual({
      status: 200,
      body: { workspaceBytes: 4_400_000_000 },
    });
  });

  test("returns null when the size could not be measured", async () => {
    const useCases = fakeUseCases({
      getWorkspaceUsage: async () => ({ workspaceBytes: null }),
    });

    const result = await send(useCases, "/api/data-location/usage");

    expect(result.body).toEqual({ workspaceBytes: null });
  });
});

describe("GET /api/factory about the away", () => {
  test("returns the away that continues", async () => {
    const base = await fakeUseCases().getFactory();
    const useCases = fakeUseCases({
      getFactory: async () => ({ ...base, away: AWAY_VIEW, hasLastAway: true }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result.body).toMatchObject({
      away: {
        id: AWAY_VIEW.id,
        startedAt: "2026-12-20T00:00:00.000Z",
        turnsOffAutoRun: true,
        counts: { turns: 1, progress: 2 },
      },
      hasLastAway: true,
    });
  });
});

describe("the access key of the API", () => {
  const authorize = (token: string) => token === "right";
  const JSON_HEADERS = { ...HOST, "Content-Type": "application/json" };

  function keyed(overrides: Partial<ApiUseCases> = {}) {
    return createApi(fakeUseCases(overrides), { authorize });
  }

  function signInWith(
    overrides: Partial<ApiUseCases["signIn"]> = {},
  ): ApiUseCases["signIn"] {
    return { ...fakeUseCases().signIn, ...overrides };
  }

  test.each([
    ["/api/factory"],
    ["/api/work-items"],
    ["/api/nothing"],
    ["/api/sign-in/open"],
    [`/api/work-items/${ID}/runs/${RUN_ID}/recording`],
    [`/api/work-items/${ID}/images/${IMAGE_ID}`],
    [`/api/work-items/${ID}/runs/${RUN_ID}/screenshots/1/wide`],
    [`/api/work-items/${ID}/runs/${RUN_ID}/screenshots/mockup`],
    // 鍵は、URL では受けない。
    [`/api/work-items/${ID}/runs/${RUN_ID}/recording?key=right`],
  ])("refuses GET %s without the key", async (path) => {
    const response = await keyed().request(path, { headers: HOST });

    expect(response.status).toBe(401);
  });

  test("answers a request with the key", async () => {
    const response = await keyed().request("/api/factory", {
      headers: { ...HOST, Authorization: "Bearer right" },
    });

    expect(response.status).toBe(200);
  });

  test("asks for no key when it is not given one to check", async () => {
    const response = await createApi(fakeUseCases()).request("/api/factory", {
      headers: HOST,
    });

    expect(response.status).toBe(200);
  });

  // idleTimeout を外すのは、鍵を確かめた後だけである。鍵のない相手に、接続を握り続けさせないため。
  test.each<[string, string, Record<string, string>, number]>([
    [
      "a long request with the key",
      "/api/github/repositories",
      { ...HOST, Authorization: "Bearer right" },
      1,
    ],
    ["a long request without the key", "/api/github/repositories", HOST, 0],
    [
      "a long request with another key",
      "/api/github/repositories",
      { ...HOST, Authorization: "Bearer wrong" },
      0,
    ],
    [
      "a long request that the guard refuses",
      "/api/github/repositories",
      { Host: "evil.example", Authorization: "Bearer right" },
      0,
    ],
    [
      "a short request with the key",
      "/api/factory",
      { ...HOST, Authorization: "Bearer right" },
      0,
    ],
  ])(
    "lifts the idle timeout only for %s",
    async (_case, path, headers, times) => {
      let lifted = 0;
      const api = createApi(fakeUseCases(), {
        authorize,
        liftIdleTimeout: () => {
          lifted += 1;
        },
      });

      await api.request(path, { headers });

      expect(lifted).toBe(times);
    },
  );

  test("does not count a refused request as work in flight", async () => {
    let counted = 0;
    const api = createApi(fakeUseCases(), {
      authorize,
      inFlight: {
        begin: () => {
          counted += 1;
          return () => {};
        },
      },
    });

    await api.request("/api/github-intake", {
      method: "POST",
      headers: JSON_HEADERS,
      body: "{}",
    });

    expect(counted).toBe(0);
  });

  test.each([
    ["opened", 204],
    ["too_soon", 429],
    ["unsupported", 501],
    ["failed", 503],
  ] as const)(
    "answers the opening that ends %s with %d, without the key",
    async (outcome, status) => {
      const api = keyed({
        signIn: signInWith({ openScreen: async () => outcome }),
      });

      const response = await api.request("/api/sign-in/open", {
        method: "POST",
        headers: JSON_HEADERS,
        body: "{}",
      });

      expect(response.status).toBe(status);
    },
  );

  test("does not open the screen for a request from another site", async () => {
    let opened = 0;
    const api = keyed({
      signIn: signInWith({
        openScreen: async () => {
          opened += 1;
          return "opened";
        },
      }),
    });

    await api.request("/api/sign-in/open", {
      method: "POST",
      headers: { ...JSON_HEADERS, Origin: "http://evil.example" },
      body: "{}",
    });

    expect(opened).toBe(0);
  });

  function exchange(api: ReturnType<typeof createApi>, body: unknown) {
    return api.request("/api/sign-in/key", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  }

  test("gives the key for a code, without the key", async () => {
    const response = await exchange(keyed(), { code: "code" });

    expect([response.status, await response.json()]).toEqual([
      200,
      { key: "key" },
    ]);
  });

  test("lets no cache keep the key", async () => {
    const response = await exchange(keyed(), { code: "code" });

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  test("answers a code that cannot be taken with 400", async () => {
    const api = keyed({
      signIn: signInWith({ exchange: () => ({ kind: "invalid" }) }),
    });

    expect((await exchange(api, { code: "code" })).status).toBe(400);
  });

  test.each([
    ["no code", {}],
    ["an empty code", { code: "" }],
    ["a code too long", { code: "a".repeat(129) }],
  ])("refuses %s before looking at it", async (_case, body) => {
    expect((await exchange(keyed(), body)).status).toBe(400);
  });

  test("mints a code for a caller with the key", async () => {
    const response = await keyed().request("/api/sign-in/codes", {
      method: "POST",
      headers: { ...JSON_HEADERS, Authorization: "Bearer right" },
      body: "{}",
    });

    expect([response.status, await response.json()]).toEqual([
      201,
      { code: "code" },
    ]);
  });

  test("mints no code for a caller without the key", async () => {
    const response = await keyed().request("/api/sign-in/codes", {
      method: "POST",
      headers: JSON_HEADERS,
      body: "{}",
    });

    expect(response.status).toBe(401);
  });
});
