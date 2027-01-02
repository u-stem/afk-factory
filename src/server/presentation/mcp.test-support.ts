/**
 * MCP の入口のテストが、共通で使う見本。
 */
import type { WorkItemDetail } from "@/server/application/get-work-item";
import type { ListedRun } from "@/server/application/list-runs";
import { createListedRunFixture } from "@/server/application/run-fixture.test-support";
import type { RunDesign } from "@/server/domain/design";
import type { OverviewQuestion } from "@/server/domain/design-overview";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { RunRequirements } from "@/server/domain/requirements";
import type { McpUseCases } from "@/server/presentation/mcp";
import {
  gateOf,
  requirementsRunOf,
  unapprovedRequirementsOf,
} from "@/shared/gate-review";
import {
  answersToSend,
  choiceBeyondDesign,
  questionsInPlay,
  startingChoice,
} from "@/shared/question-answers";

const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");
const STARTED_AT = new Date("2026-12-04T09:00:00.000Z");

export const WORK_ITEM_DETAIL: WorkItemDetail = {
  id: ID,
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
  issueDecidedOverMcp: null,
  issueLeftover: null,
  changeRequest: null,
  status: "todo",
  position: 4,
  createdAt: CREATED_AT,
  updatedAt: UPDATED_AT,
};

/** 確認を待つ要件の指紋。 */
export const REQUIREMENTS_DIGEST = "a".repeat(64);
/** 確認を待つ設計の指紋。 */
export const DESIGN_DIGEST = "d".repeat(64);

/** 承認していない要件の見本。 */
export const GATE_REQUIREMENTS: RunRequirements = {
  runId: "run-0",
  summary: "Retry at night",
  acceptanceCriteria: ["It retries"],
  constraints: ["No new dependency"],
  outOfScope: ["The screen"],
  openQuestions: [],
  digest: REQUIREMENTS_DIGEST,
  costUsd: 0.2,
  activeMs: 1000,
  createdAt: STARTED_AT,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

/** 承認していない設計の見本。問いと見本はない。 */
export const GATE_DESIGN: RunDesign = {
  runId: "run-0",
  summary: "Retry by a timer",
  approach: "Add a timer",
  files: ["src/a.ts"],
  openQuestions: [],
  digest: DESIGN_DIGEST,
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: STARTED_AT,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

/**
 * 設計の問いの見本。勧めがあり、いつも意味のある問いである。
 *
 * @param overrides 変える欄。
 */
export function gateQuestion(
  overrides: Partial<OverviewQuestion> = {},
): OverviewQuestion {
  return {
    text: "How often?",
    options: ["Every hour", "Every day"],
    recommended: 1,
    reason: "Cheap enough",
    points: ["How often it runs"],
    when: null,
    redoOptions: [],
    ...overrides,
  };
}

/**
 * 問いを持つ設計の見本。
 *
 * @param questions 要点の問い。
 * @param overrides 設計の、変える欄。
 */
export function designWith(
  questions: readonly OverviewQuestion[],
  overrides: Partial<RunDesign> = {},
): RunDesign {
  return {
    ...GATE_DESIGN,
    overview: { ...PLAIN_OVERVIEW, questions },
    ...overrides,
  };
}

const run = createListedRunFixture(STARTED_AT);

/**
 * 要件の確認で止まった実行の見本。
 *
 * @param overrides 変える欄。
 */
export function requirementsGateRun(
  overrides: Partial<ListedRun> = {},
): ListedRun {
  return run({
    result: "paused",
    pauseReason: "requirements_review",
    requirements: GATE_REQUIREMENTS,
    ...overrides,
  });
}

/**
 * 設計の確認で止まった実行の見本。承認していない要件も持つ。
 *
 * @param overrides 変える欄。
 */
export function designGateRun(overrides: Partial<ListedRun> = {}): ListedRun {
  return run({
    result: "paused",
    pauseReason: "design_review",
    requirements: GATE_REQUIREMENTS,
    design: GATE_DESIGN,
    ...overrides,
  });
}

/** 本物の画面と同じ判断の関数。`main.ts` が渡すものと同じである。 */
export const SCREEN_GATE_RULES: McpUseCases["gateRules"] = {
  gateOf,
  requirementsRunOf,
  unapprovedRequirementsOf,
  startingChoice,
  questionsInPlay,
  choiceBeyondDesign,
  answersToSend,
};

// 呼ばれないはずのユースケース。呼ばれたら、テストが落ちる。
const unused = (): never => {
  throw new Error("unused");
};

/**
 * 確認のツールのテストに渡すユースケースを作る。タスクは一時停止で、任せる設定は入である。ほかの操作は、呼ぶと投げる。
 *
 * @param overrides 替えるユースケース。
 * @returns 番号 12 が、見本のタスクを指すユースケース。
 */
export function gateUseCases(
  overrides: Partial<McpUseCases> = {},
): McpUseCases {
  return {
    listWorkItems: unused,
    listFinishedWorkItems: unused,
    getWorkItem: () => ({ ...WORK_ITEM_DETAIL, status: "paused" }),
    listRuns: () => [requirementsGateRun()],
    updateWorkItem: unused,
    moveWorkItem: unused,
    restoreWorkItem: unused,
    retryWorkItem: unused,
    holdWorkItem: unused,
    releaseWorkItem: unused,
    pauseWorkItem: unused,
    resumeWorkItem: unused,
    cancelWorkItem: unused,
    uncancelWorkItem: unused,
    listProducts: unused,
    getFactory: unused,
    getMetrics: unused,
    getMetricsSeries: unused,
    readGithubNow: unused,
    getRepeatedFailuresByKind: unused,
    addWorkItem: unused,
    openItemLimit: () => 20,
    checkWorkItemReadiness: unused,
    deleteWorkItem: unused,
    stopAutoRun: unused,
    isAlreadyDone: unused,
    findWorkItemIdByNumber: (number) => (number === 12 ? ID : undefined),
    documentApprovalDelegated: () => true,
    resultAnswersDelegated: () => false,
    confirmWorkItem: unused,
    continueWorkItem: unused,
    completeNoChange: unused,
    acknowledgeIssueChanges: unused,
    workRequestsDelegated: () => false,
    requestChanges: unused,
    withdrawChangeRequest: unused,
    requestConflictResolution: unused,
    requestRereview: unused,
    requestAudit: unused,
    startAutoRun: unused,
    githubWritesDelegated: () => false,
    closeAndCancelWorkItem: unused,
    closeAndRetryWorkItem: unused,
    requestReviewPost: unused,
    listLeftoverIssues: () => [],
    decideLeftoverIssue: unused,
    workflowApprovalDelegated: () => false,
    readWorkflowChanges: unused,
    approvePush: unused,
    readDesignMockup: () => ({ html: "<p>mockup</p>" }),
    gateRules: SCREEN_GATE_RULES,
    approveGateDocument: async () => ({ ok: true }),
    redoGateDocument: async () => ({ ok: true }),
    redoMockup: async () => ({ ok: true }),
    ...overrides,
  };
}
