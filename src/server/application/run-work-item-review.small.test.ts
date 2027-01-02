import { describe, expect, test } from "bun:test";

import type {
  AgentOutcome,
  AgentRequest,
  ReadAudit,
} from "@/server/application/ports/agent-runner";
import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubJobLog,
  GithubReviewPullRequests,
  PullRequestSnapshot,
} from "@/server/application/ports/github-review-pull-requests";
import type { PackageRegistry } from "@/server/application/ports/package-registry";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type {
  HandedPrevious,
  PullRequestReviewRecord,
  RereviewContext,
  ReviewExecution,
  ReviewReply,
} from "@/server/application/ports/pull-request-review-store";
import type {
  RepoConfig,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import type {
  PullRequestCreation,
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { WorkLogSource } from "@/server/application/ports/work-log-reader";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { reviewCiOf } from "@/server/application/review-ci";
import { createRunControl } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
import type { RunWorkItemDeps } from "@/server/application/run-work-item-context";
import {
  createFakeAgentTelemetry,
  createFakeClaimChecks,
  createFakeDesignMockups,
  createFakeDesignRefutations,
  createFakeGateRedos,
  createFakeMockupRevisions,
  createFakeMutationTests,
  createFakeOverviews,
  createFakePrePrReviews,
  createFakeReviewReaders,
  createFakeRunDesigns,
  createFakeRunImages,
  createFakeRunLaunches,
  createFakeRunRecordings,
  createFakeRunRequirements,
  createFakeRunScreenshots,
  createFakeRunSessions,
  createFakeScreenshotFiles,
  NO_MOCKUP_FORMAT,
  NO_OBJECTIONS_FORMAT,
} from "@/server/application/run-work-item-context.test-support";
import { declaredPhases } from "@/server/application/run-work-item-pattern.test-support";
import { reviewTargetOf } from "@/server/application/run-work-item-review";
import {
  REVIEW_CONTINUE_PROMPT,
  REVIEW_EXECUTE_CONTINUE_PROMPT,
  reviewExecutePrompt,
  reviewExecuteReportLines,
} from "@/server/application/run-work-item-review-prompts";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { HeadChecks } from "@/server/domain/commit-checks";
import type { ConsentedPush } from "@/server/domain/consented-push-chain";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { RevisionPush } from "@/server/domain/finding-fix-rereview";
import type { OriginRequest } from "@/server/domain/origin-request";
import type {
  ReviewChanges,
  ReviewFinding,
  ReviewMode,
  ReviewReportDraft,
} from "@/server/domain/pull-request-review";
import type { PreviousLaunch } from "@/server/domain/run-launch";
import type { WorkItem } from "@/server/domain/work-item";
import type { LaunchLabel } from "@/server/domain/work-log";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";
import {
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
} from "@/server/infrastructure/review-report";

const NOW = new Date("2026-12-10T09:00:00.000Z");
// 準備が足した直後の記録が持つ、コードを動かしたかと、読んだ場所の確かめ。
const NOT_EXECUTED = { executed: false, stopReason: null } as const;
const NO_READS = {
  started: 0,
  audited: 0,
  reads: 0,
  matched: 0,
  outside: 0,
  unconfirmed: 0,
  unknown: 0,
} as const;
const SHA = "a".repeat(40);
const HEAD = "b".repeat(40);
const MOVED = "c".repeat(40);
// 前のレビューがレビューした先頭(`PREVIOUS.headSha`)。
const PREVIOUS_HEAD = "c".repeat(40);
const NONCE = "0190-nonce";
const CONFIG_PATH = ".afktory/config.json";
const REPOSITORY_ID = "R_blog";
// 準備が読む、先頭のコミットの CI の結果。省くと、終わって通っている。
const CI_DONE: HeadChecks = {
  state: "open",
  headSha: HEAD,
  checks: [{ name: "check", outcome: "success" }],
  omitted: 0,
  rollupPending: false,
};
const CI = reviewCiOf(CI_DONE, HEAD);
// 設定(`CONFIG`)に setup のコマンドがあるときの、コードを動かす頼み。
const EXECUTE_PROMPT = reviewExecutePrompt(
  {
    hasSetup: true,
    previousHeadSha: null,
    checks: [],
    ci: CI,
    report: { previousFindings: null, aspects: ["acceptance", "impact"] },
  },
  () => NONCE,
);
// 設定の setup のコマンドが空か、設定のファイルがないときの、コードを動かす頼み。
const EXECUTE_PROMPT_WITHOUT_SETUP = reviewExecutePrompt(
  {
    hasSetup: false,
    previousHeadSha: null,
    checks: [],
    ci: CI,
    report: { previousFindings: null, aspects: ["acceptance", "impact"] },
  },
  () => NONCE,
);
// 設定に検証のコマンドがあるときの、コードを動かす頼み。
const CHECKS = [{ name: "knip", run: "env CI=true bunx knip" }];
const EXECUTE_PROMPT_WITH_CHECKS = reviewExecutePrompt(
  {
    hasSetup: true,
    previousHeadSha: null,
    checks: CHECKS,
    ci: CI,
    report: { previousFindings: null, aspects: ["acceptance", "impact"] },
  },
  () => NONCE,
);

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/blog",
  branch: "chore/afk-12",
  startedAt: NOW,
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
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
};

// hono の範囲を宣言し、4.13.23 に固定した `package.json`。
function manifestWith(range: string): string {
  return JSON.stringify({
    dependencies: { hono: range },
    overrides: { hono: "4.13.23" },
  });
}

// PR を作ったタスクの、元の依頼。
const ORIGIN_REQUEST: OriginRequest = {
  title: "Add search",
  description: "Find posts by title",
  acceptanceCriteria: [],
  constraints: [],
  outOfScope: [],
  summary: "",
  openQuestions: [],
  design: null,
  requests: [],
};

// 運用の節だけを持つ設計がある依頼。
const WITH_OPERATION: OriginRequest = {
  ...ORIGIN_REQUEST,
  design: {
    design: { summary: "S", approach: "A", files: [], openQuestions: [] },
    sections: ["operation"],
    shared: false,
  },
};

// 画面のモックアップを持つ設計がある依頼。
const WITH_MOCKUP: OriginRequest = {
  ...ORIGIN_REQUEST,
  design: {
    design: { summary: "S", approach: "A", files: [], openQuestions: [] },
    sections: ["screen"],
    shared: false,
    mockupRunId: "run-design",
  },
};

// 先頭のコミットで画面を撮った依頼。
const WITH_SCREENS: OriginRequest = {
  ...WITH_MOCKUP,
  screenshots: {
    runId: "run-origin",
    headSha: HEAD,
    mockupRunId: "run-design",
    mockupApproved: true,
    createdAt: new Date("2026-12-25T00:00:00.000Z"),
    state: "finished",
    outcome: "captured",
    reason: null,
    screens: [{ name: "Search", wide: true, narrow: false }],
  },
};

// 準備を終えて、読む途中で止まった実行。
function pausedAt(phase: Run["phase"], sessionId: string | null): Run {
  return {
    ...RUN,
    startSha: SHA,
    phase,
    sessionId,
    defaultBranch: "trunk",
  };
}

const ITEM: WorkItem = {
  id: "item-1",
  source: "github_pull_request",
  number: 12,
  title: "acme/blog#31 のレビュー",
  kind: "review",
  description: "",
  productId: "product-1",
  repository: "acme/blog",
  status: "running",
  createdAt: NOW,
  updatedAt: NOW,
  position: 1,
  effectiveProductId: "product-1",
};

const LOCATION: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: REPOSITORY_ID,
  number: 31,
  url: "https://github.com/acme/blog/pull/31",
  headShaAtLabel: HEAD,
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

// 同じリポジトリのブランチから、ログインしているユーザー自身が出した、開いている PR。
const OWN: PullRequestSnapshot = {
  viewerId: "U_me",
  viewerLogin: "me",
  id: "PR_1",
  state: "open",
  authorId: "U_me",
  isCrossRepository: false,
  headSha: HEAD,
  baseRefName: "main",
  repositoryId: REPOSITORY_ID,
  repositoryName: "acme/blog",
  bodyEditedByOther: false,
  titleEditedByOther: false,
  labels: ["afk-agent"],
  events: [
    {
      kind: "labeled",
      label: "afk-agent",
      at: new Date("2026-12-09T09:00:00.000Z"),
      actor: { kind: "user", id: "U_me" },
      labelUpdatedAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  ],
};

const CONFIG: RepoConfig = {
  setup: ["bun install", "bun run build"],
  checks: [],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

const FACTORY_STAGE: StageExtensions = {
  stage: "factory",
  sha: null,
  instructions: [{ name: "instructions.md", content: "factory rules" }],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

const EXTENSION = "acme/blog-kit";
const EXTENSION_SHA = "e".repeat(40);
const WITH_EXTENSION: Run = {
  ...RUN,
  extensionRepository: EXTENSION,
  extensionSha: EXTENSION_SHA,
};

const PRODUCT_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  stage: "product",
  sha: EXTENSION_SHA,
  instructions: [{ name: "instructions.md", content: "product rules" }],
  skills: [{ name: "product-skill", source: "/p/skills/product-skill" }],
  mcpServers: { docs: { command: "docs" } },
  allow: ["Bash(bun test)"],
};

function completed(
  structuredOutput: unknown,
  resultText = "",
  readAudit?: ReadAudit,
): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 1,
    resultText,
    structuredOutput,
    durationMs: 60_000,
    rateLimit: null,
    readAudit,
  };
}

// 形に沿った結果を、同じ内容の `json` の囲みの文にする。結果を持たない答えは、文のまま返す。
function inText(outcome: AgentOutcome): AgentOutcome {
  if (outcome.kind !== "completed" || outcome.structuredOutput === null) {
    return outcome;
  }
  return {
    ...outcome,
    structuredOutput: undefined,
    resultText: `\`\`\`json\n${JSON.stringify(outcome.structuredOutput)}\n\`\`\``,
  };
}

const ANSWER: ReviewReportDraft = {
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      label: "imo",
      depth: null,
      aspect: null,
      title: "Reads twice",
      body: "The second read can be stale.",
      checked: [],
    },
  ],
  unverified: ["The tests were not run"],
  checked: ["The cache tests"],
};

const EXPECTED_FINDING: ReviewFinding = {
  path: "src/cache.ts",
  line: 12,
  label: "imo",
  depth: null,
  aspect: null,
  title: "Reads twice",
  body: "The second read can be stale.",
  checked: [],
};

const SAFE = { safeToExecute: true, reason: "Only the tests run." };
const UNSAFE = { safeToExecute: false, reason: "The build script is odd." };

const OK_HEAD = { ok: true, sha: HEAD } as const;
const BASE_TIP = "d".repeat(40);
const MERGE_BASE = "e".repeat(40);

type Options = {
  run?: Run;
  /** 止まる前の実行が `session-1` で残した、最後の起動の記録。省くと、ない。 */
  previousLaunch?: PreviousLaunch;
  /** エージェントの結果。順に返す。例外は、投げる。 */
  outcomes?: readonly (AgentOutcome | Error)[];
  /** PR の今の姿の読み出しの答え。順に返し、尽きたら最後の答えを返す。省くと、自分の PR。 */
  snapshots?: readonly GithubAnswer<PullRequestSnapshot | null>[];
  /** PR の先頭の取り込みの答え。順に返し、尽きたら最後の答えを返す。省くと、PR の先頭。 */
  fetches?: readonly (
    | { readonly ok: true; readonly sha: string }
    | { readonly ok: false; readonly detail: string }
  )[];
  /** タスクの PR の場所。省くと `LOCATION`。null なら、PR の記録がない。 */
  location?: PullRequestTarget | null;
  /** 実行の記録。準備を終えた実行を開き直すときの値。省くと、ない。 */
  record?: PullRequestReviewRecord;
  /** 再開のときに、使える作業のフォルダがあるか。省くと、ある。 */
  worktreeExists?: boolean;
  /** 着手のコミットの設定のファイルの文面。省くと、ある(`CONFIG`)。 */
  startConfig?: RepoConfigRead;
  /** 複製を最新にできるか。 */
  syncFails?: boolean;
  /** 作業のフォルダを作れるか。 */
  worktreeFails?: boolean;
  /** `setup` のコマンドが通るか。 */
  commandsFail?: boolean;
  /** VM を開いたときに、新しく作ったか。省くと、作った。 */
  sandboxKept?: boolean;
  /** `setup` のコマンドの途中で、VM を使えなくなるか。 */
  sandboxFails?: boolean;
  /** タスクが、先に中止などへ動かされているか。状態の移し替えが断られる。 */
  workItemMoved?: boolean;
  /** タスクの、ほかの実行。省くと、ない。 */
  otherRuns?: readonly Run[];
  /** PR の先頭の木の、追跡しているパス。省くと、空。 */
  paths?: readonly string[];
  /** PR の先頭の木のパスを、読めないか。 */
  listPathsFails?: boolean;
  /** 実行が始まったときの設定。省くと、既定の設定。 */
  settings?: Partial<FactorySettings>;
  /** コードを動かす前の読み直しで、タスクの PR の場所がなくなるか。準備の読み出しまでは、ある。 */
  locationVanishes?: boolean;
  /** コードを動かす前の読み直しで、タスクのプロダクトが見つからないか。 */
  productIsGone?: boolean;
  /** プロダクトのラベルの接頭辞。省くと、ファクトリー全体の接頭辞を使う。 */
  labelPrefix?: string | null;
  /** 登録した行の GitHub の ID。省くと、行がない。 */
  registeredId?: string | null;
  /** タスクの、使うプロダクト。省くと `product-1`。null なら、決まっていない。 */
  effectiveProductId?: string | null;
  /** プロダクトの拡張リポジトリの段。省くと、使わない。 */
  productStage?: StageExtensions;
  /** リポジトリの拡張の段の中身。 */
  repositoryStage?: Partial<StageExtensions>;
  /** 先頭のコミットのチェックの読み出し。省くと、終わって通っている(`CI_DONE`)。 */
  headChecks?: GithubAnswer<HeadChecks | null>;
  /** PR の、衝突の解消だけの実行の記録。省くと、ない。 */
  resolutions?: readonly ConsentedPush[];
  /** PR の、push した修正の実行の記録。省くと、ない。`fails` なら、読むと例外を投げる。 */
  revisionPushes?: readonly RevisionPush[] | "fails";
  creations?: readonly PullRequestCreation[] | "fails";
  /** ジョブの ID ごとの、ログの読み出し。省くと、GitHub に断られる。 */
  jobLogs?: Readonly<Record<number, GithubAnswer<GithubJobLog | null>>>;
  /** 再レビューとしての文脈。省くと、最初のレビュー(`label`)。 */
  rereview?: RereviewContext;
  /** 頼みを作った後に、DB が返す再レビューの文脈。省くと、変わらない。報告を書く間に、DB の答えが変わった場合を作る。 */
  rereviewAfterPrompt?: RereviewContext;
  /** 変更の要約の範囲。省くと、取り込み先の先頭と PR の先頭に、共通の祖先がない。 */
  range?: {
    readonly mergeBase: string;
    readonly diff: readonly TreeDiffEntry[];
    readonly diffFails?: boolean;
  };
  /** コミットごとの、パスとファイルの中身。省くと、どのファイルもない。 */
  trees?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** npm のレジストリの記録の答え。省くと、どのパッケージもない。 */
  readRecord?: PackageRegistry["readRecord"];
  /** 前のレビューの先頭から PR の先頭までに、変わったファイルのパス。省くと、変わったファイルはない。 */
  changedSincePrevious?: readonly string[];
  /** 前のレビューの先頭から PR の先頭までの差分を、読めないか(前のコミットが複製にない)。 */
  changedSincePreviousFails?: boolean;
  /** 前のレビューの先頭が、PR の先頭の祖先か。省くと、祖先でない。`fails` なら、確かめると例外を投げる。 */
  previousIsAncestor?: boolean | "fails";
  /** 前のレビューの先頭からの差分を読んでいる間に、実行を止めるか。 */
  stopsWhileReadingChangedFiles?: boolean;
  /** 変更の要約を読んでいる間に、実行を止める(一時停止と中止が使う合図)か。 */
  stopsWhileReading?: boolean;
  /** PR を作ったタスクの、元の依頼の読み出し。省くと、記録で決まらない PR。 */
  readOriginRequest?: RunWorkItemDeps["readOriginRequest"];
  /** PR を作った実行が残した、撮った画面の画像。省くと、ない。 */
  screenshotFiles?: RunWorkItemDeps["screenshotFiles"];
  textDiff?: (from: string, to: string) => string;
  /** 実行の作業ログの読み出し。省くと、空のログ。 */
  readWorkLog?: (stopRun: () => void) => Promise<WorkLogSource>;
  /** 変更の要約を実行に書けないか。 */
  summaryWriteFails?: boolean;
  /** 起動の前に読む claude の版。省くと、読めない。 */
  claudeVersion?: string;
  /** 作業のフォルダの、変わったファイルの読み出しの答え。順に返し、尽きたら空を返す。`undefined` は読めないこと、例外は投げること。 */
  changedPaths?: readonly (readonly string[] | undefined | Error)[];
};

function setUp(options: Options = {}) {
  const updates: RunChanges[] = [];
  const events: string[] = [];
  const requests: AgentRequest[] = [];
  const commands: string[] = [];
  const statuses: { from: string; to: string; reason: string }[] = [];
  const written: MergedExtensions[] = [];
  const recorded: Omit<
    PullRequestReviewRecord,
    keyof ReviewExecution | "reads" | "previous" | "changes" | "diffRead"
  >[] = [];
  // 準備が書いた、変更の範囲。書いた順。
  const changesRecorded: (ReviewChanges | null)[] = [];
  const modesChanged: ReviewMode[] = [];
  // 頼みが書いた、見せた前のレビューの値。書いた順。
  const handed: (HandedPrevious | null)[] = [];
  let stored: PullRequestReviewRecord | undefined = options.record;
  const reads: string[] = [];
  const logged: [string, unknown][] = [];
  // 祖先かを確かめた、リポジトリと2つのコミット。確かめた順。
  const ancestry: [string, string, string][] = [];
  const notes: string[] = [];
  const syncs: (string | undefined)[] = [];
  const control = createRunControl();
  const settled: ReviewExecution[] = [];
  const fetched: [string, number][] = [];
  const treeDiffs: [string, string][] = [];
  const adopted: [string, Date][] = [];
  let adoptedBeforeLookup = false;
  const worktrees: [string, string, string][] = [];
  const waits: number[] = [];
  // npm のレジストリに、記録を問い合わせたパッケージの名前。
  const asked: string[] = [];
  const mcpRuns: Parameters<RunWorkItemDeps["factoryMcpServers"]>[0][] = [];
  let lookups = 0;
  const untrustedFlags: (boolean | undefined)[] = [];
  const inspected: string[] = [];
  const removed: string[] = [];
  const outcomes = [...(options.outcomes ?? [])];
  const snapshots = [...(options.snapshots ?? [{ ok: true, value: OWN }])];
  const fetches = [...(options.fetches ?? [OK_HEAD])];
  const changedPaths = [...(options.changedPaths ?? [])];
  const run = options.run ?? RUN;
  const location =
    options.location === undefined ? LOCATION : (options.location ?? undefined);
  const startConfig: RepoConfigRead = options.startConfig ?? {
    kind: "present",
    config: CONFIG,
  };

  const reviewPullRequests: Pick<
    GithubReviewPullRequests,
    "readPullRequest" | "readHeadChecks" | "readJobLog"
  > = {
    readPullRequest: async () => {
      events.push("readPullRequest");
      const answer = snapshots.length > 1 ? snapshots.shift() : snapshots[0];
      return answer ?? { ok: true, value: null };
    },
    readHeadChecks: async () => {
      events.push("readHeadChecks");
      return options.headChecks ?? { ok: true, value: CI_DONE };
    },
    readJobLog: async (repository, jobId) => {
      events.push(`readJobLog ${repository} ${jobId}`);
      return options.jobLogs?.[jobId] ?? { ok: true, value: null };
    },
  };

  const runLaunches = createFakeRunLaunches();
  if (options.previousLaunch !== undefined) {
    const { toolSet, requestedModel } = options.previousLaunch;
    runLaunches.add(
      {
        runId: run.id,
        label: "implementing",
        claudeCodeVersion: null,
        initializedAt: NOW,
        telemetryKey: null,
        requestedModel,
        requestedEffort: null,
        model: null,
        usedModels: null,
        callTotals: null,
      },
      { sessionId: "session-1", toolSet },
    );
  }
  const runWorkItem = createRunWorkItem({
    runs: {
      findById: (id) =>
        // 実物の保存先と同じく、実行に書いた段階を、読み直した行に映す。
        id === run.id
          ? {
              ...run,
              phase:
                updates.findLast((changes) => changes.phase !== undefined)
                  ?.phase ?? run.phase,
            }
          : undefined,
      update: (_id, changes) => {
        if (changes.changeSummary !== undefined) {
          if (options.summaryWriteFails === true) {
            throw new Error("database is locked");
          }
          events.push("summary");
        }
        updates.push(changes);
        return true;
      },
      lastPushedSha: () => null,
      listConflictResolutions: (repository, prNumber) => {
        events.push(`resolutions ${repository}#${prNumber}`);
        return options.resolutions ?? [];
      },
      listPullRequestCreations: () => {
        if (options.creations === "fails") {
          throw new Error("database is locked");
        }
        return options.creations ?? [];
      },
      listRevisionPushes: (repository, prNumber) => {
        events.push(`revisionPushes ${repository}#${prNumber}`);
        if (options.revisionPushes === "fails") {
          throw new Error("database is locked");
        }
        return options.revisionPushes ?? [];
      },
      prBodies: () => [],
      prBodyHead: () => null,
      listByWorkItem: () => [run, ...(options.otherRuns ?? [])],
      targetShas: () => [],
    },
    runSessions: createFakeRunSessions(),
    runLaunches,
    apiCalls: { addAll: () => {}, listByLaunch: () => [] },
    prePrReviews: createFakePrePrReviews(),
    reviewReaders: createFakeReviewReaders(),
    mutationReport: { read: async () => ({ kind: "missing" }) },
    runOutputs: { prepare: async () => {}, take: async () => {} },
    mutationTests: createFakeMutationTests(),
    recordingVideos: { open: async () => undefined },
    recordingFiles: {
      sizeOf: () => Promise.reject(new Error("not used")),
    },
    runRecordings: createFakeRunRecordings(),
    screenshotFiles: options.screenshotFiles ?? createFakeScreenshotFiles(),
    runScreenshots: createFakeRunScreenshots(),
    claimChecks: createFakeClaimChecks(),
    workLog: {
      countSummaries: async () => 0,
      read: async () =>
        (await options.readWorkLog?.(() => control.stop(RUN.id))) ?? {
          lines: [],
          headCut: false,
        },
    },
    launchRecords: { listByWorkItem: () => new Map() },
    mergedAudits: { findAuditedMergeCommit: () => undefined },
    runRequirements: createFakeRunRequirements(),
    requirementsRedos: createFakeGateRedos(),
    runDesigns: createFakeRunDesigns(),
    designRefutations: createFakeDesignRefutations(createFakeRunDesigns()),
    designRefutationFormat: NO_OBJECTIONS_FORMAT,
    designMockups: createFakeDesignMockups([
      {
        runId: "run-design",
        costUsd: 1,
        activeMs: 1000,
        createdAt: new Date("2026-12-25T00:00:00.000Z"),
        outcome: "drawn",
        reason: null,
        html: "<p>After</p>",
        assumptions: [],
        openPoints: [],
      },
    ]),
    replaceFile: async () => {},
    ...createFakeRunImages({}).deps,
    designMockupFormat: NO_MOCKUP_FORMAT,
    ...createFakeOverviews(),
    designRedos: createFakeGateRedos(),
    mockupRevisions: createFakeMockupRevisions(),
    inputRequests: {
      findByContinuationRunId: () => undefined,
      continuedEntriesOn: () => [],
    },
    workItems: {
      parkForInput: () => false,
      findById: (id) =>
        id === ITEM.id
          ? {
              ...ITEM,
              effectiveProductId:
                options.effectiveProductId === undefined
                  ? ITEM.effectiveProductId
                  : options.effectiveProductId,
            }
          : undefined,
      setStatus: (_id, from, to, change) => {
        events.push(`status ${to}`);
        statuses.push({ from, to, reason: String(change.reason) });
        if (change.run !== undefined) updates.push(change.run);
        return true;
      },
      finish: (_id, from, to, change) => {
        if (options.workItemMoved === true) return false;
        events.push(`status ${to}`);
        statuses.push({ from, to, reason: String(change.reason) });
        if (change.run !== undefined) updates.push(change.run);
        return true;
      },
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    git: {
      sync: async (_repository, branch) => {
        syncs.push(branch);
        if (options.syncFails === true) {
          return { ok: false, detail: "offline" };
        }
        return {
          ok: true,
          defaultBranch: "trunk",
          sha: SHA,
          ...(branch === undefined ? {} : { branchHead: BASE_TIP }),
        };
      },
      branchTaken: async () => false,
      readFile: async (_fullName, _sha, path) =>
        path === CONFIG_PATH ? "config" : undefined,
      listFiles: async () => [],
      listPaths: async () => {
        if (options.listPathsFails === true) throw new Error("no tree");
        return options.paths ?? [];
      },
      exportDirectory: async () => {},
      createWorktree: async (
        _repository,
        worktree,
        branch,
        base,
        untrusted,
      ) => {
        events.push("createWorktree");
        worktrees.push([worktree, branch, base]);
        untrustedFlags.push(untrusted);
        return options.worktreeFails !== true;
      },
      hasWorktree: async () => options.worktreeExists ?? true,
      removeWorktree: async (_repository, worktree) => {
        events.push("removeWorktree");
        removed.push(worktree);
      },
      currentBranch: async () => RUN.branch,
      commitsBetween: async () => [],
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      branchHead: async () => {
        inspected.push("branchHead");
        return undefined;
      },
      isClean: async () => {
        inspected.push("isClean");
        return true;
      },
      changesSince: async () => {
        throw new Error("a review is not verified");
      },
      writePatch: async () => {
        inspected.push("writePatch");
      },
      treeDiff: async (_repository, from, to) => {
        treeDiffs.push([from, to]);
        // 前のレビューの先頭からの差分は、変更の要約の差分とは別に答える。
        if (from === PREVIOUS_HEAD) {
          if (options.stopsWhileReadingChangedFiles === true) {
            control.stop(RUN.id);
          }
          if (options.changedSincePreviousFails === true) {
            throw new Error("the commit is gone");
          }
          return (options.changedSincePrevious ?? []).map((path) => ({
            status: "M",
            path,
            oldMode: "100644",
            newMode: "100644",
            oldOid: null,
            newOid: null,
            added: 1,
            deleted: 1,
          }));
        }
        if (options.stopsWhileReading === true) control.stop(RUN.id);
        if (options.range?.diffFails === true) throw new Error("git failed");
        return options.range?.diff ?? [];
      },
      writeTextDiff: async () => "",
      fullContextDiff: async () => "",
      textDiff: async (_repository, from, to) =>
        options.textDiff?.(from, to) ?? "",
      listSymlinks: async () => [],
      readBlob: async () => ({ kind: "text", text: "" }),
      readTreeFile: async (_repository, sha, path) => {
        const text = options.trees?.[sha]?.[path];
        return text === undefined ? { kind: "absent" } : { kind: "text", text };
      },
      blobSizes: async () => new Map(),
      mergeForResolution: async () => ({
        kind: "clean",
        mergeCommit: "0".repeat(40),
      }),
      conflictMarkerPaths: async () => [],
      firstParent: async () => null,
      nameUses: async (_repository, commit, names) =>
        names.map((name) => ({ name, path: `src/${commit}.ts`, line: 7 })),
      sealMerge: async () => "0".repeat(40),
      readIdentity: async () => ({ name: "A", email: "a@example.com" }),
      readCommitObject: async () => "",
      supportsMergeResolution: async () => true,
      changedPaths: async () => {
        if (changedPaths.length === 0) return [];
        const answer = changedPaths.shift();
        if (answer instanceof Error) throw answer;
        return answer;
      },
      isAncestor: async (repository, ancestor, descendant) => {
        ancestry.push([repository, ancestor, descendant]);
        if (options.previousIsAncestor === "fails") {
          throw new Error("missing commit");
        }
        return options.previousIsAncestor ?? false;
      },
      mergeBase: async () => options.range?.mergeBase,
      fetchPullRequestHead: async (repository, number) => {
        events.push("fetchPullRequestHead");
        fetched.push([repository, number]);
        const answer = fetches.length > 1 ? fetches.shift() : fetches[0];
        return answer ?? { ok: false, detail: "no answer" };
      },
      restoreWorktree: async () => {},
      isIgnored: async () => false,
    },
    openConfinement: async () => {
      events.push("openConfinement");
      return { ok: true, place: CONFINED };
    },
    openSandbox: async ({ run: { id }, mode }) => {
      events.push(`open ${id} ${mode}`);
      return {
        ok: true,
        place: { kind: "sandbox", name: `afk-${id}` },
        needsSetup: options.sandboxKept !== true,
        markPrepared: () => {},
      };
    },
    commands: {
      run: async (_cwd, command) => {
        events.push("command");
        commands.push(command);
        if (options.sandboxFails === true) {
          return { ok: false, output: "no daemon", sandboxFailed: true };
        }
        return options.commandsFail === true
          ? { ok: false, output: "failed" }
          : { ok: true, output: "" };
      },
    },
    agentVersion: { read: async () => options.claudeVersion ?? null },
    agent: {
      run: async (request) => {
        events.push("agent");
        requests.push(request);
        const outcome = outcomes.shift() ?? completed(ANSWER, "Done.");
        if (outcome instanceof Error) throw outcome;
        if (outcome.sessionId !== null)
          request.onInit({
            sessionId: outcome.sessionId,
            claudeCodeVersion: null,
            model: null,
          });
        // 道具の呼び出しを断る起動は、形を渡されないので、同じ答えを文で返す。
        return request.denyToolCalls === true ? inText(outcome) : outcome;
      },
    },
    pullRequests: {
      addLabel: async () => ({ ok: true, detail: "" }),
      commentWithFiles: async () => ({ ok: true, detail: "" }),
      push: async () => {
        throw new Error("a review pushes nothing");
      },
      create: async () => {
        throw new Error("a review opens no pull request");
      },
      findOpen: async () => undefined,
      rewriteBody: async () => ({ ok: true, detail: "" }),
      state: async () => ({
        state: "open",
        mergeable: "mergeable",
        baseRefName: "main",
        headSha: null,
        approved: false,
        autoMerge: false,
      }),
    },
    changeRequests: {
      findByRunId: () => undefined,
      recordReplies: () => undefined,
      clearReplies: () => undefined,
    },
    leaks: {
      scan: async () => {
        throw new Error("a review is not scanned");
      },
      scanText: async () => {
        throw new Error("a review is not scanned");
      },
    },
    packageRegistry: {
      lookup: async () => ({ kind: "missing" }),
      readRecord: async (name, ranges, signal) => {
        asked.push(name);
        return (
          options.readRecord?.(name, ranges, signal) ?? { kind: "missing" }
        );
      },
    },
    packageRanges: SEMVER_RANGES,
    readOriginRequest: options.readOriginRequest ?? (() => null),
    parseToml: (text: string): unknown => Bun.TOML.parse(text),
    parseYaml: (text: string): unknown => Bun.YAML.parse(text),
    dependencyDeadline: () => new AbortController().signal,
    checkPushTarget: async () => ({ kind: "clear" }),
    issues: { findByWorkItem: () => undefined },
    splits: {
      findParentOf: () => undefined,
      findByParent: () => undefined,
      listChildren: () => [],
      recordArrival: () => undefined,
    },
    products: {
      findRunLimits: () => undefined,
      listIntakeProducts: () => ({
        products:
          options.productIsGone === true
            ? []
            : [
                {
                  id: "product-1",
                  name: "Blog",
                  issueLabelPrefix: options.labelPrefix ?? null,
                  repositories: [],
                },
              ],
        unreadable: [],
      }),
      findRepository: (_productId, fullName) =>
        options.registeredId === undefined
          ? undefined
          : {
              id: "row-1",
              productId: "product-1",
              fullName,
              githubId: options.registeredId,
              lastCheck: null,
            },
    },
    ciExposure: {
      read: async () => ({ ok: true, value: { actionsEnabled: false } }),
    },
    extensions: {
      write: async (runDir, merged) => {
        written.push(merged);
        return {
          dir: `${runDir}/ext`,
          expected: {
            tools: ["Bash", "Edit", "Read"],
            mcpServers: Object.keys(merged.mcpServers),
            pluginName: "afk",
            skills: [],
            agents: [],
            permissionMode: "bypassPermissions",
            disallowedTools: [],
          },
          record: merged.record,
          findChange: async () => undefined,
        };
      },
    },
    status: { recordRateLimit: () => {} },
    clock: { now: () => NOW },
    cleanups: { schedule: () => {}, take: () => undefined },
    control,
    pullRequestConflicts: { set: () => undefined },
    joinableStatus: async () => undefined,
    findingHolds: { labelOf: () => undefined },
    ciJobs: { readHeadChecks: async () => ({ ok: true, value: null }) },
    jobLogs: { readJobLog: async () => ({ ok: true, value: null }) },
    githubBackoff: createQueryBackoff(),
    ids: { generate: () => NONCE },
    agentTelemetry: createFakeAgentTelemetry(),
    dirs: { runs: "/data/runs" },
    local: { folders: [], people: [], userName: "" },
    logError: (message, error) => {
      logged.push([message, error]);
    },
    log: (message) => {
      notes.push(message);
    },
    auditProposals: { known: () => [], numbers: () => new Set<number>() },
    makeDefectItems: () => ({ items: [], left: 0 }),
    addProposalItems: () => {},
    onItemsAdded: () => {},
    readProductStage: async () => ({
      ok: true,
      stage: options.productStage ?? PRODUCT_STAGE,
    }),
    readRepositoryStage: async () => ({
      ...FACTORY_STAGE,
      stage: "repository",
      sha: SHA,
      instructions: [],
      skills: [{ name: "repo-skill", source: "/r/skills/repo-skill" }],
      mcpServers: { repo: { command: "repo" } },
      ...options.repositoryStage,
    }),
    factoryStage: FACTORY_STAGE,
    factorySetupStage: FACTORY_STAGE,
    factoryMcpServers: (mcpRun) => {
      mcpRuns.push(mcpRun);
      return { "afk-github": { url: "http://127.0.0.1/agent-mcp" } };
    },
    factoryPrTemplate: "factory template",
    parseRepoConfig: (text) => {
      return text === "config" ? startConfig : { kind: "missing" };
    },
    prText: {
      jsonSchema: "{}",
      parse: () => undefined,
      parseText: () => undefined,
    },
    entryReplies: {
      jsonSchema: "{}",
      prBodyJsonSchema: "{}",
      parse: () => undefined,
      parsePrBody: () => undefined,
      parseResolvedFindings: () => [],
    },
    findingAnswers: { jsonSchema: "{}", parse: () => undefined },
    unseenScreens: { jsonSchema: "{}", parse: () => undefined },
    // PR の本文の主張の判定は、主張を1つも挙げない。
    claimJudge: { jsonSchema: "{}", parse: () => [] },
    setupPrText: {
      jsonSchema: "{}",
      parse: () => undefined,
      parseText: () => undefined,
    },
    requirementsFormat: {
      jsonSchema: "{}",
      parse: () => ({ kind: "invalid" }),
    },
    designFormat: { jsonSchema: "{}", parse: () => ({ kind: "invalid" }) },
    investigationReport: { jsonSchema: "{}", parse: () => undefined },
    reviewReport: REVIEW_REPORT_FORMAT,
    reviewCoordination: { jsonSchema: "{}", parse: () => undefined },
    reviewTriage: REVIEW_TRIAGE_FORMAT,
    pullRequestIntake: {
      adoptKeptRelabel: (workItemId, startedAt) => {
        adopted.push([workItemId, startedAt]);
      },
      findByWorkItem: () => {
        if (lookups === 0) adoptedBeforeLookup = adopted.length > 0;
        lookups += 1;
        return options.locationVanishes === true && lookups > 1
          ? undefined
          : location;
      },
    },
    reviewPullRequests,
    reviews: {
      record: (review) => {
        events.push("record");
        recorded.push(review);
        // 本物の記録と同じに、準備が足した行を、報告を書くときに読み戻せるようにする。
        stored = {
          ...review,
          ...NOT_EXECUTED,
          previous: null,
          reads: NO_READS,
          changes: null,
          diffRead: [],
        };
      },
      changeMode: (_runId, mode) => {
        modesChanged.push(mode);
      },
      recordChanges: (_runId, changes) => {
        events.push("recordChanges");
        changesRecorded.push(changes);
      },
      markDiffRead: () => {},
      findByRunId: () => stored,
      recordPrevious: (_runId, previous) => {
        events.push("recordPrevious");
        handed.push(previous);
        if (stored !== undefined) stored = { ...stored, previous };
      },
      // 頼みを作った後に、DB の答えが変わった場合(`rereviewAfterPrompt`)を作れる。
      findRereview: () =>
        handed.length > 0 && options.rereviewAfterPrompt !== undefined
          ? options.rereviewAfterPrompt
          : (options.rereview ?? {
              trigger: "label",
              replies: [],
              previous: null,
            }),
      settle: (_runId, execution) => {
        events.push("settle");
        settled.push(execution);
      },
      beginReads: (runId) => {
        reads.push(`begin ${runId}`);
      },
      endReads: (runId, audit) => {
        reads.push(`end ${runId} ${JSON.stringify(audit)}`);
      },
    },
    wait: async (milliseconds) => {
      events.push("wait");
      waits.push(milliseconds);
    },
  });

  return {
    asked,
    start: () => runWorkItem(RUN.id),
    updates,
    events,
    requests,
    commands,
    statuses,
    written,
    recorded,
    changesRecorded,
    modesChanged,
    handed,
    reads,
    logged,
    ancestry,
    notes,
    syncs,
    settled,
    fetched,
    treeDiffs,
    adopted,
    adoptedBeforeLookup: () => adoptedBeforeLookup,
    worktrees,
    waits,
    mcpRuns,
    untrustedFlags,
    inspected,
    removed,
    latest: (): RunChanges =>
      updates.reduce<RunChanges>(
        (all, changes) => ({ ...all, ...changes }),
        {},
      ),
  };
}

// 読む、判断、報告まで、実行の順に返す答え。
const READ = completed(null, "Read the diff.");
// エージェントの起動の途中で、VM を使えなくなった答え。
const SANDBOX_LOST: AgentOutcome = {
  kind: "sandbox_failed",
  sessionId: "session-1",
  totalCostUsd: 1,
  detail: "no daemon",
  durationMs: 1,
  rateLimit: null,
};
const REPORT_ANSWER = completed(ANSWER);

// 囲いを使う実行の場所。
const CONFINED = {
  kind: "confined",
  paths: {
    worktree: "/w",
    clone: "/c",
    home: "/h",
    outputs: "/out",
    runFolders: [],
  },
} as const;

// codex のモデルを、レビューに選んだ設定。リポジトリは囲いを求めないので、読ませることしかできない。
const READS_ONLY: Options = {
  settings: { agentModel: "opus", reviewModel: "gpt-6-luna" },
};
// 同じ設定で、リポジトリが囲いを求め、渡せない拡張もない。コードを動かせる。
const CODEX_RUNS: Options = {
  ...READS_ONLY,
  startConfig: {
    kind: "present",
    config: { ...CONFIG, requires: ["confinement"] },
  },
  repositoryStage: { mcpServers: {} },
};

// 読むだけの起動に渡す道具。
const READ_TOOLS = ["Read", "Grep", "Glob"] as const;

const OTHER: PullRequestSnapshot = { ...OWN, authorId: "U_other" };

describe("the preparation of a review", () => {
  test("makes the worktree as one of an untrusted tree", async () => {
    const world = setUp();

    await world.start();

    expect(world.untrustedFlags).toEqual([true]);
  });

  test("records the head, the commit of the configuration and the mode of the run", async () => {
    const world = setUp();

    await world.start();

    expect(world.recorded).toEqual([
      {
        id: NONCE,
        pullRequestId: "PR_1",
        runId: "run-1",
        headSha: HEAD,
        viewerLogin: "me",
        configSha: SHA,
        mode: "executing",
        allowedMode: "executing",
        trigger: "label",
        draftPolicy: "others",
        createdAt: NOW,
      },
    ]);
  });

  test("starts the range from the head of the pull request, not from the commit of the configuration", async () => {
    const world = setUp();

    await world.start();

    expect(world.worktrees).toEqual([
      ["/data/runs/run-1/worktree", "chore/afk-12", HEAD],
    ]);
  });

  test("limits what the agent reads from GitHub to the pull request and the user's own words when the code may run", async () => {
    const world = setUp();

    await world.start();

    expect(world.mcpRuns).toEqual([
      {
        id: "run-1",
        repository: "acme/blog",
        scope: {
          pullRequestNumber: 31,
          pullRequestId: "PR_1",
          headSha: HEAD,
          viewerLogin: "me",
        },
      },
    ]);
  });

  // 読むだけでも、指摘は、自動の修正に渡りうる。ほかの人の文を、読ませない。
  test("limits what the agent reads from GitHub when only the model keeps the code from running", async () => {
    const world = setUp({ ...READS_ONLY, outcomes: [READ, REPORT_ANSWER] });

    await world.start();

    expect(world.mcpRuns).toEqual([
      {
        id: "run-1",
        repository: "acme/blog",
        scope: {
          pullRequestNumber: 31,
          pullRequestId: "PR_1",
          headSha: HEAD,
          viewerLogin: "me",
        },
      },
    ]);
  });

  test("does not limit what the agent reads from GitHub when the review only reads", async () => {
    const world = setUp({ snapshots: [{ ok: true, value: OTHER }] });

    await world.start();

    expect(world.mcpRuns).toEqual([
      { id: "run-1", repository: "acme/blog", reviewedPullRequest: 31 },
    ]);
  });

  test("does not give a read-only review a scope, which would narrow it to the words of the user", async () => {
    const world = setUp({ snapshots: [{ ok: true, value: OTHER }] });

    await world.start();

    expect(world.mcpRuns[0]).not.toHaveProperty("scope");
  });

  test("does not give an executing review the exemption of a read-only review", async () => {
    const world = setUp();

    await world.start();

    expect(world.mcpRuns[0]).not.toHaveProperty("reviewedPullRequest");
  });

  test("tells the read-only start the skills and agents that the tree of the pull request adds", async () => {
    const world = setUp({
      paths: [".claude/skills/deploy/SKILL.md", "src/index.ts"],
    });

    await world.start();

    expect(world.requests[0]?.expected.projectNames).toEqual(["deploy"]);
  });

  test("fails with setup_failed when the tree of the pull request cannot be listed", async () => {
    const world = setUp({ listPathsFails: true });

    await world.start();

    expect(world.latest()).toMatchObject({
      failureKind: "setup_failed",
      failureDetail: expect.stringContaining("could not list the files"),
    });
  });

  test("writes the commit of the configuration as the start of the run", async () => {
    const world = setUp();

    await world.start();

    expect(world.latest()).toMatchObject({
      startSha: SHA,
      defaultBranch: "trunk",
    });
  });

  test("takes the head of the pull request from the references of the repository", async () => {
    const world = setUp();

    await world.start();

    expect(world.fetched).toEqual([["acme/blog", 31]]);
  });

  test("reads the pull request again before it takes the head", async () => {
    const world = setUp();

    await world.start();

    expect(
      world.events.indexOf("readPullRequest") <
        world.events.indexOf("fetchPullRequestHead"),
    ).toBe(true);
  });

  test("runs no setup command while it prepares", async () => {
    const world = setUp({ outcomes: [READ, completed(UNSAFE), REPORT_ANSWER] });

    await world.start();

    expect(world.commands).toEqual([]);
  });

  test.each([
    ["the viewer wrote it in the same repository", OWN, "executing"],
    ["another person wrote it", OTHER, "read_only"],
    ["it comes from a fork", { ...OWN, isCrossRepository: true }, "read_only"],
    ["no user wrote it", { ...OWN, authorId: null }, "read_only"],
  ] as const)(
    "decides the mode from the pull request read now: %s",
    async (_case, snapshot, mode) => {
      const world = setUp({ snapshots: [{ ok: true, value: snapshot }] });

      await world.start();

      expect(world.recorded[0]?.mode).toBe(mode);
    },
  );

  test.each([
    [
      "the viewer wrote it in the same repository",
      OWN,
      "executing",
      "model_only_reads",
    ],
    [
      "it comes from a fork",
      { ...OWN, isCrossRepository: true },
      "read_only",
      "fork",
    ],
  ] as const)(
    "reads only with a model that can only read, and records what the pull request allows: %s",
    async (_case, snapshot, allowedMode, reason) => {
      const world = setUp({
        ...READS_ONLY,
        snapshots: [{ ok: true, value: snapshot }],
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      const report = world.latest().reviewReport;
      expect({
        recorded: [world.recorded[0]?.mode, world.recorded[0]?.allowedMode],
        reported: [report?.mode, report?.readOnlyReason],
      }).toEqual({
        recorded: ["read_only", allowedMode],
        reported: ["read_only", reason],
      });
    },
  );

  describe("with codex, in a repository that asks for the confinement", () => {
    test("runs the code in the confinement after the reading", async () => {
      const world = setUp({
        ...CODEX_RUNS,
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect([
        world.recorded[0]?.mode,
        world.latest().placeKind,
        world.latest().reviewReport?.executed,
        world.requests.map(({ model, readOnly }) => [model, readOnly]),
      ]).toEqual([
        "executing",
        "confined",
        true,
        [
          ["gpt-6-luna", true],
          ["gpt-6-luna", true],
          ["gpt-6-luna", false],
          ["gpt-6-luna", false],
        ],
      ]);
    });

    test.each<[string, Options]>([
      [
        "the repository",
        {
          repositoryStage: { mcpServers: { wiki: { url: "https://a.test" } } },
        },
      ],
      ["the product", { run: WITH_EXTENSION }],
    ])(
      "only reads when the extension of %s has what codex cannot be given",
      async (_name, options) => {
        const world = setUp({
          ...CODEX_RUNS,
          ...options,
          outcomes: [READ, REPORT_ANSWER],
        });

        await world.start();

        expect([
          world.latest().reviewReport?.readOnlyReason,
          world.events.includes("openConfinement"),
        ]).toEqual(["model_only_reads", false]);
      },
    );

    // ラベルを付け直せば動かせるので、そう伝える。
    test("keeps the reason of the pull request", async () => {
      const world = setUp({
        ...CODEX_RUNS,
        location: { ...LOCATION, headShaAtLabel: MOVED },
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect(world.latest().reviewReport?.readOnlyReason).toBe("head_moved");
    });
  });

  test("reads only a pull request whose head moved after the label", async () => {
    const world = setUp({ location: { ...LOCATION, headShaAtLabel: MOVED } });

    await world.start();

    expect(world.recorded[0]?.mode).toBe("read_only");
  });

  test("reads only a pull request with no record of the head at the label", async () => {
    const world = setUp({ location: { ...LOCATION, headShaAtLabel: null } });

    await world.start();

    expect(world.recorded[0]?.mode).toBe("read_only");
  });

  describe("when the label was read too late to record the head", () => {
    const LATE = { ...LOCATION, headShaAtLabel: null };
    const creation = (pushedSha: string | null) => ({
      runId: "run-origin",
      workItemId: "origin",
      repositoryId: null,
      pushedSha,
    });

    test("lets the code run at the commit that the factory made the pull request with", async () => {
      const world = setUp({ location: LATE, creations: [creation(HEAD)] });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("executing");
    });

    test.each([
      ["the head moved since then", [creation(MOVED)]],
      ["the commit was not recorded", [creation(null)]],
      ["the factory did not make the pull request", []],
      ["the records cannot be read", "fails"],
    ] as const)("reads only when %s", async (_case, creations) => {
      const world = setUp({ location: LATE, creations });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });
  });

  describe("when pushes of the factory moved the head after the label", () => {
    // ラベルに同意したのは MOVED で、ファクトリーの実行が、PR の先頭(HEAD)を push した。
    const AFTER_LABEL = { ...LOCATION, headShaAtLabel: MOVED };
    const BETWEEN = "d".repeat(40);
    const RESOLUTION = { kind: "auto_conflict", finding: null } as const;
    const REQUEST = { kind: "screen", finding: null } as const;
    const RESOLVED = [
      { headSha: MOVED, pushedSha: HEAD, entries: [RESOLUTION] },
    ];
    const FIXED_THEN_RESOLVED = [
      { headSha: MOVED, pushedSha: BETWEEN, entries: [REQUEST] },
      { headSha: BETWEEN, pushedSha: HEAD, entries: [RESOLUTION] },
    ];

    test.each([
      ["a conflict resolution", RESOLVED],
      [
        "a fix that a person asked for",
        [{ headSha: MOVED, pushedSha: HEAD, entries: [REQUEST] }],
      ],
      ["a fix and then a conflict resolution", FIXED_THEN_RESOLVED],
    ])(
      "lets the code run in the first review after %s",
      async (_what, revisionPushes) => {
        const world = setUp({ location: AFTER_LABEL, revisionPushes });

        await world.start();

        expect(world.recorded[0]?.mode).toBe("executing");
      },
    );

    test("reads the records of the pull request after it took the head", async () => {
      const world = setUp({ location: AFTER_LABEL, revisionPushes: RESOLVED });

      await world.start();

      expect(
        world.events.filter((event) =>
          ["fetchPullRequestHead", "revisionPushes acme/blog#31"].includes(
            event,
          ),
        ),
      ).toEqual(["fetchPullRequestHead", "revisionPushes acme/blog#31"]);
    });

    test.each([
      ["a conflict resolution", RESOLVED],
      ["a fix and then a conflict resolution", FIXED_THEN_RESOLVED],
    ])(
      "lets the code run after the label was put on again and %s",
      async (_what, revisionPushes) => {
        const world = setUp({
          location: AFTER_LABEL,
          revisionPushes,
          rereview: { trigger: "relabel", replies: [], previous: null },
        });

        await world.start();

        expect(world.recorded[0]?.mode).toBe("executing");
      },
    );

    test("reads only when another push came between the pushes of the factory", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        revisionPushes: [
          { headSha: MOVED, pushedSha: BETWEEN, entries: [REQUEST] },
          { headSha: "e".repeat(40), pushedSha: HEAD, entries: [REQUEST] },
        ],
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when the fix carried a finding of a read-only review", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        revisionPushes: [
          {
            headSha: MOVED,
            pushedSha: HEAD,
            entries: [
              {
                kind: "review_finding",
                finding: { reviewMode: "read_only", reviewedHeadSha: MOVED },
              },
            ],
          },
        ],
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when there is no record of the head at the label", async () => {
      const world = setUp({
        location: { ...LOCATION, headShaAtLabel: null },
        revisionPushes: RESOLVED,
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only in a re-review that a reply started", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        resolutions: [{ headSha: MOVED, pushedSha: HEAD }],
        revisionPushes: RESOLVED,
        rereview: { trigger: "reply", replies: [], previous: null },
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only a pull request from a fork", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        revisionPushes: RESOLVED,
        snapshots: [{ ok: true, value: { ...OWN, isCrossRepository: true } }],
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when the records cannot be read, and says so in the log", async () => {
      const world = setUp({ location: AFTER_LABEL, revisionPushes: "fails" });

      await world.start();

      expect([
        world.recorded[0]?.mode,
        world.logged.map(([message]) => message),
      ]).toEqual([
        "read_only",
        [
          "Failed to read the factory pushes to the pull request of review run run-1:",
        ],
      ]);
    });
  });

  test("removes the half-made work tree before it prepares again", async () => {
    const world = setUp({ run: { ...RUN, startSha: SHA } });

    await world.start();

    expect(
      world.events.indexOf("removeWorktree") <
        world.events.indexOf("createWorktree"),
    ).toBe(true);
  });

  test("tries again when the head moved between the two reads", async () => {
    const world = setUp({
      snapshots: [
        { ok: true, value: OWN },
        { ok: true, value: { ...OWN, headSha: MOVED } },
      ],
      fetches: [{ ok: true, sha: MOVED }],
    });

    await world.start();

    expect(world.recorded[0]?.headSha).toBe(MOVED);
  });

  test("waits two seconds before it reads again", async () => {
    const world = setUp({
      snapshots: [
        { ok: true, value: OWN },
        { ok: true, value: { ...OWN, headSha: MOVED } },
      ],
      fetches: [{ ok: true, sha: MOVED }],
    });

    await world.start();

    expect(world.waits).toEqual([2000]);
  });

  test("tries three times in all when the head keeps moving", async () => {
    const world = setUp({
      snapshots: [{ ok: true, value: OWN }],
      fetches: [{ ok: true, sha: MOVED }],
    });

    await world.start();

    expect(world.fetched).toHaveLength(3);
  });

  test("fails when the head still moves at the third read", async () => {
    const world = setUp({
      snapshots: [{ ok: true, value: OWN }],
      fetches: [{ ok: true, sha: MOVED }],
    });

    await world.start();

    expect(world.latest().failureDetail).toContain(
      "the head of the pull request moved",
    );
  });

  test("does not wait when the head holds at the first read", async () => {
    const world = setUp();

    await world.start();

    expect(world.waits).toEqual([]);
  });

  test("cancels the item for the reason pr_taken when a newer item reviews the pull request", async () => {
    const world = setUp({ location: { ...LOCATION, superseded: true } });

    await world.start();

    expect(world.statuses).toEqual([
      { from: "running", to: "canceled", reason: "pr_taken" },
    ]);
  });

  test("ends the run as canceled, not failed, when a newer item reviews the pull request", async () => {
    const world = setUp({ location: { ...LOCATION, superseded: true } });

    await world.start();

    expect(world.latest()).toMatchObject({ result: "canceled" });
  });

  test("still ends the run as canceled when the item was moved before a newer item took the pull request", async () => {
    const world = setUp({
      location: { ...LOCATION, superseded: true },
      workItemMoved: true,
    });

    await world.start();

    expect(world.latest()).toMatchObject({ result: "canceled" });
  });

  test("does not read the pull request when a newer item reviews it", async () => {
    const world = setUp({ location: { ...LOCATION, superseded: true } });

    await world.start();

    expect(world.events).not.toContain("readPullRequest");
  });

  test("takes the consent of a kept re-label for the item and the start of the run", async () => {
    const world = setUp();

    await world.start();

    expect(world.adopted).toEqual([[ITEM.id, RUN.startedAt]]);
  });

  test("takes the consent of a kept re-label before it reads the record of the pull request", async () => {
    const world = setUp();

    await world.start();

    expect(world.adoptedBeforeLookup()).toBe(true);
  });

  test("fails with setup_failed when the item has no pull request", async () => {
    const world = setUp({ location: null });

    await world.start();

    expect(world.statuses).toEqual([
      { from: "running", to: "failed", reason: "setup_failed" },
    ]);
  });

  test("fails with setup_failed when the repository cannot be synced", async () => {
    const world = setUp({ syncFails: true });

    await world.start();

    expect(world.latest()).toMatchObject({
      failureKind: "setup_failed",
      failureDetail: expect.stringContaining("offline"),
    });
  });

  test("fails with setup_failed when the pull request cannot be read", async () => {
    const world = setUp({
      snapshots: [{ ok: false, failure: "gh_network" }],
    });

    await world.start();

    expect(world.latest().failureDetail).toContain("gh_network");
  });

  test("fails with setup_failed when the pull request is gone", async () => {
    const world = setUp({ snapshots: [{ ok: true, value: null }] });

    await world.start();

    expect(world.latest().failureKind).toBe("setup_failed");
  });

  test.each([
    ["closed", { ...OWN, state: "closed" }],
    ["merged", { ...OWN, state: "merged" }],
  ] as const)(
    "cancels the item for the reason pr_closed when the pull request is %s",
    async (_case, snapshot) => {
      const world = setUp({ snapshots: [{ ok: true, value: snapshot }] });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "canceled", reason: "pr_closed" },
      ]);
    },
  );

  describe("when the item has a run with a report already", () => {
    const REPORTED_RUN: Run = {
      ...RUN,
      id: "run-0",
      reviewReport: {
        outcome: "reviewed",
        stopReason: null,
        summary: "Done.",
        findings: [],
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
      },
    };

    test.each([
      ["closed", "pr_closed"],
      ["merged", "pr_merged"],
    ] as const)(
      "finishes the item as done for the reason of a pull request that is %s",
      async (state, reason) => {
        const world = setUp({
          snapshots: [{ ok: true, value: { ...OWN, state } }],
          otherRuns: [REPORTED_RUN],
        });

        await world.start();

        expect(world.statuses).toEqual([
          { from: "running", to: "done", reason },
        ]);
      },
    );

    test("counts a report that cannot be read as a report", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: { ...OWN, state: "merged" } }],
        otherRuns: [{ ...RUN, id: "run-0", reviewReportUnreadable: true }],
      });

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["done"]);
    });

    test("does not count the report of this run itself", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: { ...OWN, state: "merged" } }],
        run: { ...REPORTED_RUN, id: RUN.id },
      });

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["canceled"]);
    });
  });

  test("still ends the run as canceled when the item was moved before", async () => {
    const world = setUp({
      snapshots: [{ ok: true, value: { ...OWN, state: "closed" } }],
      workItemMoved: true,
    });

    await world.start();

    expect(world.latest()).toMatchObject({ result: "canceled" });
  });

  test("ends the run as canceled, not failed, when the pull request is closed", async () => {
    const world = setUp({
      snapshots: [{ ok: true, value: { ...OWN, state: "closed" } }],
    });

    await world.start();

    expect(world.latest()).toMatchObject({ result: "canceled" });
  });

  test("does not take the head of a pull request that is closed", async () => {
    const world = setUp({
      snapshots: [{ ok: true, value: { ...OWN, state: "closed" } }],
    });

    await world.start();

    expect(world.fetched).toEqual([]);
  });

  test("fails when the item is placed in another repository than its pull request", async () => {
    const world = setUp({
      run: { ...RUN, repository: "acme/other" },
      registeredId: "R_other",
    });

    await world.start();

    expect(world.latest().failureDetail).toContain(
      "not in the repository of its pull request",
    );
  });

  test("compares the names of the repositories when the item has no product", async () => {
    const world = setUp({ effectiveProductId: null });

    await world.start();

    expect(world.recorded).toHaveLength(1);
  });

  test("accepts a repository that was renamed, since the ids are the same", async () => {
    const world = setUp({
      run: { ...RUN, repository: "acme/old-name" },
      registeredId: REPOSITORY_ID,
    });

    await world.start();

    expect(world.recorded).toHaveLength(1);
  });

  test("fails with setup_failed when the head cannot be taken", async () => {
    const world = setUp({ fetches: [{ ok: false, detail: "no such ref" }] });

    await world.start();

    expect(world.latest().failureDetail).toBe("no such ref");
  });

  test("fails with setup_failed when the work tree cannot be made", async () => {
    const world = setUp({ worktreeFails: true });

    await world.start();

    expect(world.latest().failureDetail).toContain(
      "could not create a worktree",
    );
  });

  test("goes on without a configuration file", async () => {
    const world = setUp({
      startConfig: { kind: "missing" },
      outcomes: [READ, completed(SAFE), READ, REPORT_ANSWER],
    });

    await world.start();

    expect(world.commands).toEqual([]);
  });

  test("tells the run of the code that no setup was run when there is no configuration file", async () => {
    const world = setUp({
      startConfig: { kind: "missing" },
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[2]?.prompt).toBe(EXECUTE_PROMPT_WITHOUT_SETUP);
  });

  test("tells the run of the code that no setup was run when the setup of the configuration is empty", async () => {
    const world = setUp({
      startConfig: { kind: "present", config: { ...CONFIG, setup: [] } },
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[2]?.prompt).toBe(EXECUTE_PROMPT_WITHOUT_SETUP);
  });

  test("runs every launch of a review that runs the code on the choice for the review: read, triage, execute, report", async () => {
    const world = setUp({
      startConfig: { kind: "present", config: { ...CONFIG, setup: [] } },
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      settings: {
        agentModel: "opus",
        agentEffort: "high",
        reviewModel: "sonnet",
      },
    });

    await world.start();

    expect(
      world.requests.map((request) => [request.model, request.effort]),
    ).toEqual([
      ["sonnet", "high"],
      ["sonnet", "high"],
      ["sonnet", "high"],
      ["sonnet", "high"],
    ]);
  });
});

// 読むだけのレビューが受け取る拡張は、文だけである。手法のファイルは、その文に含む。
test("reads a pull request with the method files of the repository", async () => {
  const world = setUp({
    snapshots: [{ ok: true, value: OTHER }],
    repositoryStage: {
      methods: [
        { name: "afk-review-acceptance.md", content: "Look at our orders." },
      ],
    },
  });

  await world.start();

  expect(world.requests[0]?.prompt).toContain(
    "受け入れる人です。\n    Look at our orders.",
  );
});

describe("the result of the CI that the preparation hands to the prompts", () => {
  const readOnly = { snapshots: [{ ok: true, value: OTHER }] } as const;
  const FAILED: HeadChecks = {
    ...CI_DONE,
    checks: [
      { name: "check", outcome: "success" },
      { name: "e2e", outcome: "failure" },
    ],
  };

  test("tells the first prompt that the CI of the head has finished", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "この PR の先頭のコミットの CI は、終わっています。",
    );
  });

  test("hands the names and the outcomes of the checks in a fence", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "<ci-checks-0190-nonce>\n[success] check\n</ci-checks-0190-nonce>",
    );
  });

  // 同じセッションの続きから再開すると、CI を読み直さないことがあり、そのときは、報告の頼みに判断の決まりが入らない。
  test("tells the first prompt how to write the judgement of a failed check, for a run that resumes before the report", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: FAILED },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "概要の結論の直後に、チェックの名前、判断、原因を書いてください。",
    );
  });

  test("tells the first prompt to report a failed check first", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: FAILED },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "失敗したチェックがあります。原因を、渡したログと、PR の差分とコードから探してください。",
    );
  });

  const FAILED_JOB: HeadChecks = {
    ...CI_DONE,
    checks: [
      {
        name: "e2e",
        outcome: "failure",
        job: { id: 9, runId: 1, startedAt: null, completedAt: null },
      },
      { name: "legacy", outcome: "error" },
    ],
  };
  const JOB_LOG = {
    ok: true,
    value: { steps: [], text: "(fail) opens the list" },
  } as const;

  test("hands the log of a failed job, and names the check whose log is missing", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: FAILED_JOB },
      jobLogs: { 9: JOB_LOG },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "ジョブ: e2e\n失敗したステップ: 不明(ログ全体から選んだ)\n\n(fail) opens the list\n",
    );
    expect(world.requests[0]?.prompt).toContain(
      "[GitHub Actions のジョブではない] legacy",
    );
  });

  test.each(["label", "relabel", "reply", "fix"] as const)(
    "hands the log of a failed job to a review started by %s",
    async (trigger) => {
      const world = setUp({
        ...readOnly,
        headChecks: { ok: true, value: FAILED_JOB },
        jobLogs: { 9: JOB_LOG },
        rereview: { trigger, replies: [], previous: null },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain("(fail) opens the list");
    },
  );

  test("hands the log to the stage that runs the code too", async () => {
    const world = setUp({
      headChecks: { ok: true, value: FAILED_JOB },
      jobLogs: { 9: JOB_LOG },
      outcomes: [completed(null, "Read."), completed(SAFE)],
    });

    await world.start();

    expect(world.requests[2]?.prompt).toContain("(fail) opens the list");
  });

  test("still reviews when no log can be read", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: FAILED_JOB },
      jobLogs: { 9: { ok: false, failure: "gh_timeout" } },
    });

    await world.start();

    expect(world.latest().result).toBe("succeeded");
    expect(world.requests[0]?.prompt).toContain(
      "[読み出しに失敗したか、大きすぎる] e2e",
    );
  });

  test.each<[string, HeadChecks, readonly string[]]>([
    ["a job failed", FAILED_JOB, [`readJobLog ${RUN.repository} 9`]],
    ["no check failed", CI_DONE, []],
    ["the head moved", { ...FAILED_JOB, headSha: MOVED }, []],
  ])("reads the logs as needed when %s", async (_case, value, reads) => {
    const world = setUp({ ...readOnly, headChecks: { ok: true, value } });

    await world.start();

    expect(
      world.events.filter((event) => event.startsWith("readJobLog")),
    ).toEqual([...reads]);
  });

  test("asks the report to say first that a check failed", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: FAILED },
    });

    await world.start();

    expect(world.requests.at(-1)?.prompt).toContain(
      "先頭のコミットの CI に、失敗したチェックがありました。",
    );
  });

  test.each([
    [FAILED, true],
    [CI_DONE, false],
  ])("records in the report whether a check failed", async (value, failed) => {
    const world = setUp({ ...readOnly, headChecks: { ok: true, value } });

    await world.start();

    expect(world.latest().reviewReport?.ciFailed).toBe(failed);
  });

  test("does not ask the report about a failed check when none failed", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests.at(-1)?.prompt).not.toContain("失敗したチェック");
  });

  test("tells the first prompt that the CI is still running", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: {
        ok: true,
        value: {
          ...CI_DONE,
          checks: [{ name: "e2e", outcome: "in_progress" }],
        },
      },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "この PR の先頭のコミットの CI は、まだ終わっていません。",
    );
  });

  test("tells the first prompt that no check is reported", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: { ...CI_DONE, checks: [] } },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "CI のチェックが報告されていません。",
    );
  });

  test("tells the first prompt that the result cannot be handed when gh fails", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: false, failure: "gh_timeout" },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "CI の結果は、この頼みでは渡せません。",
    );
  });

  test("tells that the result cannot be handed when GitHub finds no checks to read", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: true, value: null },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "CI の結果は、この頼みでは渡せません。",
    );
  });

  test("does not hand the checks of another commit as the result of this head", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: {
        ok: true,
        value: { ...CI_DONE, headSha: MOVED },
      },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "CI の結果は、この頼みでは渡せません。",
    );
  });

  test("still reviews when the checks cannot be read", async () => {
    const world = setUp({
      ...readOnly,
      headChecks: { ok: false, failure: "gh_timeout" },
    });

    await world.start();

    expect(world.latest().result).toBe("succeeded");
  });

  test("reads the checks of the pull request of the item once", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.events.filter((event) => event === "readHeadChecks")).toEqual([
      "readHeadChecks",
    ]);
  });
});

describe("a review that only reads", () => {
  const readOnly = { snapshots: [{ ok: true, value: OTHER }] } as const;

  test("moves through the phases preparing, implementing and reporting", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(
      world.updates.flatMap((changes) =>
        changes.phase === undefined ? [] : [changes.phase],
      ),
    ).toEqual(["preparing", "implementing", "reporting"]);
  });

  test("writes the phases that the review pattern declares, without the run", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(
      world.updates.flatMap((changes) =>
        changes.phase === undefined ? [] : [changes.phase],
      ),
    ).toEqual([...declaredPhases("review", ["verifying"])]);
  });

  test("reads with the tools that read, then writes the report with the same tools", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests.map((request) => request.expected.tools)).toEqual([
      ["Read", "Grep", "Glob"],
      ["Read", "Grep", "Glob"],
    ]);
  });

  test("hands the report the same servers as the read, and denies every call", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(
      world.requests.map((request) => [
        request.expected.mcpServers,
        request.denyToolCalls === true,
      ]),
    ).toEqual([
      [["afk-github"], false],
      [["afk-github"], true],
    ]);
  });

  test("asks for the choice of the review in both the read and the report", async () => {
    const world = setUp({
      ...readOnly,
      settings: {
        agentModel: "opus",
        reviewModel: "haiku",
      },
    });

    await world.start();

    expect(world.requests.map((request) => request.model)).toEqual([
      "haiku",
      "haiku",
    ]);
  });

  test("asks for no model and no effort in any launch when none is chosen", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(
      world.requests.map((request) => [request.model, request.effort]),
    ).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  test("starts both the read and the report as read-only runs", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests.map((request) => request.readOnly)).toEqual([
      true,
      true,
    ]);
  });

  test("does not give the checks of the configuration to a review that does not run the code", async () => {
    const world = setUp({
      ...readOnly,
      startConfig: {
        kind: "present",
        config: { ...CONFIG, checks: CHECKS },
      },
    });

    await world.start();

    expect(
      world.requests.filter((request) =>
        request.prompt.includes("env CI=true bunx knip"),
      ),
    ).toEqual([]);
  });

  test("records implementing for the read and reporting for the report", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests.map((request) => request.launchLabel)).toEqual([
      "implementing",
      "reporting",
    ]);
  });

  test("hands only the GitHub-reading server to the read", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests[0]?.expected.mcpServers).toEqual(["afk-github"]);
  });

  test("asks for the report in the text, without a schema", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(
      world.requests.map((request) => request.jsonSchema === null),
    ).toEqual([true, true]);
  });

  test("writes the start of the read and the audit that the read returned", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        completed(null, "Read the diff.", {
          reads: 5,
          matched: 5,
          outside: 1,
          unconfirmed: 0,
          unknown: 0,
        }),
        REPORT_ANSWER,
      ],
    });

    await world.start();

    expect(world.reads).toEqual([
      "begin run-1",
      'end run-1 {"reads":5,"matched":5,"outside":1,"unconfirmed":0,"unknown":0}',
    ]);
  });

  test("writes the audit of a read that did not complete", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        {
          kind: "error",
          sessionId: "session-1",
          totalCostUsd: null,
          detail: "claude exited",
          durationMs: 1,
          rateLimit: null,
          readAudit: {
            reads: 2,
            matched: 2,
            outside: 2,
            unconfirmed: 0,
            unknown: 0,
          },
        },
      ],
    });

    await world.start();

    expect(world.reads).toEqual([
      "begin run-1",
      'end run-1 {"reads":2,"matched":2,"outside":2,"unconfirmed":0,"unknown":0}',
    ]);
  });

  test("writes no audit when the read returned none", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.reads).toEqual(["begin run-1", "end run-1 undefined"]);
  });

  test("never asks whether the code may run", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.requests).toHaveLength(2);
  });

  test("runs no setup command", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.commands).toEqual([]);
  });

  test("tells the agent that nothing is written to GitHub and that the code is not run", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    const prompt = world.requests[0]?.prompt ?? "";
    expect([
      prompt.includes("PR #31 のレビューです"),
      prompt.includes(
        "PR へのコメント、ブランチの切り替えは、しないでください",
      ),
      prompt.includes("この PR のコードは動かしません"),
      prompt.includes(HEAD),
    ]).toEqual([true, true, true, true]);
  });

  test("keeps only the instructions of the stages of the product and the repository", async () => {
    const world = setUp({
      ...readOnly,
      run: WITH_EXTENSION,
    });

    await world.start();

    expect(world.written[0]).toMatchObject({
      skills: [],
      agents: [],
      allow: [],
      deny: [],
      hooks: false,
      mcpServers: { "afk-github": { url: "http://127.0.0.1/agent-mcp" } },
    });
  });

  test("gives the agent only the instructions for reading GitHub, at every launch", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(new Set(world.requests.map(({ audience }) => audience))).toEqual(
      new Set(["github"]),
    );
  });

  test("still tells the instructions of the product to the agent", async () => {
    const world = setUp({
      ...readOnly,
      run: WITH_EXTENSION,
    });

    await world.start();

    expect(world.written[0]?.instructions.github).toContain("product rules");
  });

  test("writes the report with the facts that the factory decided", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.latest().reviewReport).toEqual({
      outcome: "reviewed",
      stopReason: null,
      summary: ANSWER.summary,
      findings: [EXPECTED_FINDING],
      unverified: ANSWER.unverified,
      checked: ["The cache tests"],
      ciFailed: false,
      aspects: ["acceptance", "impact"],
      headSha: HEAD,
      mode: "read_only",
      readOnlyReason: "other_author",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    });
  });

  test("does not run git on the tree when the review only reads", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.inspected).toEqual([]);
  });

  test("ends the run as succeeded and reports the item", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect([world.statuses, world.latest().result]).toEqual([
      [{ from: "running", to: "reported", reason: "reported" }],
      "succeeded",
    ]);
  });

  test("removes the work tree after the status is written", async () => {
    const world = setUp({ ...readOnly });

    await world.start();

    expect(world.events.slice(-2)).toEqual([
      "status reported",
      "removeWorktree",
    ]);
  });

  test("asks once more when the first answer is not in the shape", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [READ, completed(null, "text"), REPORT_ANSWER],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({ unstructured: false });
  });

  test("makes a report of the plain text when no answer is in the shape", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        completed(null),
        completed(null, "first"),
        completed(null, "second"),
      ],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      unstructured: true,
      summary: "second",
      findings: [],
    });
  });

  test("uses the text of the read before the text of the answers", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [READ, completed(null, "first"), completed(null, "second")],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      unstructured: true,
      summary: "Read the diff.",
    });
  });

  test("never shows the JSON of an answer that could not be read", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        completed(null),
        completed({ findings: [] }),
        completed({ findings: [] }),
      ],
    });

    await world.start();

    expect([world.latest().failureKind, world.latest().reviewReport]).toEqual([
      "no_result",
      undefined,
    ]);
  });

  test("uses the text of the first answer when the second has none", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        completed(null),
        completed(null, "first"),
        completed(null, "  "),
      ],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({ summary: "first" });
  });

  test("uses the text of the read when the report calls wrote none", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [completed(null, "the read"), completed(null), completed(null)],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      unstructured: true,
      summary: "the read",
    });
  });

  test("fails with no_result when the agent wrote nothing at all", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [completed(null), completed(null), completed(null)],
    });

    await world.start();

    expect(world.latest().failureKind).toBe("no_result");
  });

  test.each([
    ["budget_exceeded", "the report call used up the budget"],
    ["sandbox_failed", "the sandbox failed during the report call"],
  ] as const)(
    "keeps the text of the read as the report when the report call ends with %s",
    async (kind, note) => {
      const world = setUp({
        ...readOnly,
        outcomes: [
          completed(null, "the read"),
          {
            kind,
            sessionId: "session-1",
            totalCostUsd: 20,
            detail: "over",
            durationMs: 1,
            rateLimit: null,
          },
        ],
      });

      await world.start();

      expect([
        world.latest().reviewReport,
        world.latest().failureDetail,
      ]).toEqual([
        expect.objectContaining({ unstructured: true, summary: "the read" }),
        `${note}; the text of the review is the report`,
      ]);
    },
  );

  test("does not keep the text as the report when the report call threw an error that is not a failure of the run", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [completed(null, "the read"), new Error("disk is gone")],
    });

    await world.start();

    expect(world.latest().reviewReport).toBeUndefined();
  });

  test("fails when the report call failed and there is no text to keep", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        completed(null),
        {
          kind: "error",
          sessionId: "session-1",
          totalCostUsd: 1,
          detail: "crashed",
          durationMs: 1,
          rateLimit: null,
        },
      ],
    });

    await world.start();

    expect(world.latest().failureKind).toBe("agent_error");
  });

  test("fails with the kind of the failure that cannot be kept as text", async () => {
    const world = setUp({
      ...readOnly,
      outcomes: [
        completed(null, "the read"),
        {
          kind: "extension_mismatch",
          sessionId: "session-1",
          mismatches: ["tools"],
          durationMs: 1,
        },
      ],
    });

    await world.start();

    expect(world.latest().failureKind).toBe("extension_mismatch");
  });
});

// 起動の印の後に、コマンドを1つ動かし終えた作業ログ。
function commandLogOf(label: LaunchLabel): WorkLogSource {
  return {
    headCut: false,
    lines: [
      {
        kind: "launch",
        entryId: "0:0",
        at: null,
        label,
        marked: true,
        launchKey: null,
      },
      {
        kind: "tool_use",
        entryId: "1:0",
        at: null,
        id: "toolu_1",
        name: "Bash",
        input: { command: "bun test src/cache.test.ts" },
        parentId: null,
      },
      { kind: "tool_result", id: "toolu_1", content: "ok", error: false },
    ],
  };
}

describe("a review that may run the code", () => {
  test("gives the agent the instructions of a session that works", async () => {
    const world = setUp();

    await world.start();

    expect(new Set(world.requests.map(({ audience }) => audience))).toEqual(
      new Set(["work"]),
    );
  });

  describe("whether the code was run", () => {
    const reviewed = async (
      ranPrCode: boolean,
      readWorkLog: Options["readWorkLog"],
    ) => {
      const world = setUp({
        outcomes: [
          READ,
          completed(SAFE),
          inText(completed({ ...ANSWER, ranPrCode })),
        ],
        ...(readWorkLog === undefined ? {} : { readWorkLog }),
      });
      await world.start();
      return world;
    };

    test.each([
      ["a command in the stage and the answer", true, "verifying", true],
      ["no answer that it was run", false, "verifying", false],
      ["a command only in another stage", true, "implementing", false],
    ] as const)(
      "reports it with %s",
      async (_case, answer, label, expected) => {
        const world = await reviewed(answer, async () => commandLogOf(label));

        expect(world.latest().reviewReport).toMatchObject({
          executed: true,
          stopReason: null,
          ranPrCode: expected,
        });
      },
    );

    // codex は、読む段階でも、ファイルをシェルで読む。切れた所の成功したコマンドが、どちらの段階のものか分からない。
    test.each<[string, Options, boolean]>([
      ["a model of claude", {}, true],
      ["a model of codex", CODEX_RUNS, false],
    ])(
      "judges a command of a log that was cut by the model (%s)",
      async (_case, options, expected) => {
        const world = setUp({
          ...options,
          outcomes: [
            READ,
            completed(SAFE),
            inText(completed({ ...ANSWER, ranPrCode: true })),
          ],
          readWorkLog: async () => ({
            headCut: true,
            lines: commandLogOf("verifying").lines.slice(1),
          }),
        });

        await world.start();

        expect(world.latest().reviewReport?.ranPrCode).toBe(expected);
      },
    );

    test("keeps the record that the run of the code began when nothing was run", async () => {
      const world = await reviewed(false, undefined);

      expect(world.settled).toEqual([{ executed: true, stopReason: null }]);
    });

    test("does not say that the code was run when the work log cannot be read", async () => {
      const world = await reviewed(true, async () => {
        throw new Error("unreadable");
      });

      expect(world.latest().reviewReport).toMatchObject({
        summary: ANSWER.summary,
        ranPrCode: false,
      });
    });

    test("writes no report when the run is stopped while the work log is read", async () => {
      const world = await reviewed(true, async (stopRun) => {
        stopRun();
        return commandLogOf("verifying");
      });

      expect(world.latest().reviewReport).toBeUndefined();
    });

    test("stops before it asks for the report when the run is stopped while the work log is read", async () => {
      const world = setUp({
        outcomes: [READ, completed(SAFE), completed(null, "ran")],
        readWorkLog: async (stopRun) => {
          stopRun();
          return commandLogOf("verifying");
        },
      });

      await world.start();

      expect(world.notes).toEqual([]);
    });
  });

  describe("when the run of the code wrote the report in its last message", () => {
    const ran = () =>
      setUp({
        outcomes: [READ, completed(SAFE), inText(completed(ANSWER))],
      });

    test("does not launch the report call", async () => {
      const world = ran();

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "implementing",
        "verifying",
      ]);
    });

    test("writes the report from the last message of the run of the code", async () => {
      const world = ran();

      await world.start();

      expect(world.latest().reviewReport).toMatchObject({
        outcome: "reviewed",
        mode: "executing",
        executed: true,
        stopReason: null,
        summary: ANSWER.summary,
        findings: [EXPECTED_FINDING],
      });
    });

    test("asks for the failed check of the CI in the report of the run of the code", async () => {
      const world = setUp({
        headChecks: {
          ok: true,
          value: {
            ...CI_DONE,
            checks: [{ name: "e2e", outcome: "failure" }],
          },
        },
        outcomes: [READ, completed(SAFE), inText(completed(ANSWER))],
      });

      await world.start();

      expect(world.requests[2]?.prompt).toEndWith(
        reviewExecuteReportLines({
          previousFindings: null,
          ciFailed: true,
          aspects: ["acceptance", "impact"],
        }).join("\n"),
      );
    });

    test("does not log that it asked again", async () => {
      const world = ran();

      await world.start();

      expect(world.notes).toEqual([]);
    });
  });

  describe("when the last message of the run of the code had no report in the form", () => {
    const fellBack = (last: AgentOutcome) =>
      setUp({ outcomes: [READ, completed(SAFE), last, REPORT_ANSWER] });

    test.each([
      ["prose", completed(null, "ran")],
      ["a report that is not in the form", inText(completed({ findings: [] }))],
    ])(
      "asks for the report in a separate call when it is %s",
      async (_case, last) => {
        const world = fellBack(last);

        await world.start();

        expect([
          world.requests.map((request) => request.launchLabel),
          world.latest().reviewReport,
        ]).toMatchObject([
          ["implementing", "implementing", "verifying", "reporting"],
          { executed: true, summary: ANSWER.summary },
        ]);
      },
    );

    test("logs that it asked for the report in a separate call", async () => {
      const world = fellBack(completed(null, "ran"));

      await world.start();

      expect(world.notes).toEqual([
        "Asked for the review report of run run-1 in a separate call: the last message of the run of the code had no report in the form",
      ]);
    });

    test("does not use a fenced answer of the run of the code as the plain report", async () => {
      const world = setUp({
        outcomes: [
          READ,
          completed(SAFE),
          inText(completed({ findings: [] })),
          completed(null),
          completed(null),
        ],
      });

      await world.start();

      expect(world.latest().reviewReport).toMatchObject({
        unstructured: true,
        summary: "Read the diff.",
      });
    });
  });

  test("uses the text of the run of the code before the text of the read", async () => {
    const world = setUp({
      outcomes: [
        READ,
        completed(SAFE),
        completed(null, "ran"),
        completed(null, "first"),
        completed(null, "second"),
      ],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      executed: true,
      ranPrCode: false,
      unstructured: true,
      summary: "ran",
    });
  });

  test("uses the text of the read when the run of the code wrote none", async () => {
    const world = setUp({
      outcomes: [
        READ,
        completed(SAFE),
        completed(null),
        completed(null),
        completed(null),
      ],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      executed: true,
      summary: "Read the diff.",
    });
  });

  test("reads, asks, runs the setup, runs the code and writes the report", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null, "ran"), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests.map((request) => request.expected.tools)).toEqual([
      ["Read", "Grep", "Glob"],
      ["Read", "Grep", "Glob"],
      ["Bash", "Edit", "Read"],
      ["Bash", "Edit", "Read"],
    ]);
  });

  describe("when the read can share the tools of the run of the code", () => {
    const SHARED = {
      claudeVersion: "2.1.354",
      repositoryStage: { mcpServers: {} },
      paths: ["src/cache.ts"],
      outcomes: [READ, completed(SAFE), completed(null, "ran"), REPORT_ANSWER],
    } as const;
    const SHARED_TOOLS = ["Bash", "Edit", "Read", "Grep", "Glob"];

    test("gives every launch the same tools and the same servers", async () => {
      const world = setUp(SHARED);

      await world.start();

      expect(
        world.requests.map((request) => [
          request.expected.tools,
          request.expected.mcpServers,
        ]),
      ).toEqual(Array(4).fill([SHARED_TOOLS, ["afk-github"]]));
    });

    test("lets only the run of the code call the tools that act", async () => {
      const world = setUp(SHARED);

      await world.start();

      expect(
        world.requests.map((request) => [
          request.readOnly,
          request.sharesWorkTools === true,
          request.denyToolCalls === true,
        ]),
      ).toEqual([
        [true, true, false],
        [true, true, true],
        [false, false, false],
        [true, true, true],
      ]);
    });

    test("still counts the places that the read looked at", async () => {
      const world = setUp(SHARED);

      await world.start();

      expect(world.reads).toEqual(["begin run-1", "end run-1 undefined"]);
    });

    test("fails when the read changed a tracked file", async () => {
      const world = setUp({
        ...SHARED,
        changedPaths: [[], ["src/cache.ts"]],
      });

      await world.start();

      expect([world.latest().failureKind, world.requests.length]).toEqual([
        "extension_mismatch",
        1,
      ]);
    });

    test("fails when the files cannot be checked after the read", async () => {
      const world = setUp({ ...SHARED, changedPaths: [[], undefined] });

      await world.start();

      expect(world.latest().failureKind).toBe("extension_mismatch");
    });

    test("goes on when the read left only a new file", async () => {
      const world = setUp({ ...SHARED, changedPaths: [[], [".DS_Store"]] });

      await world.start();

      expect(world.requests).toHaveLength(4);
    });

    test.each([
      ["the version is too old", { claudeVersion: "2.1.294" }],
      [
        "a tracked file is already changed",
        { changedPaths: [["src/cache.ts"]] },
      ],
      ["the files cannot be read", { changedPaths: [new Error("git failed")] }],
      [
        "there is another MCP server",
        { repositoryStage: { mcpServers: { repo: {} } } },
      ],
      [
        "the product extension has hooks",
        {
          run: WITH_EXTENSION,
          productStage: { ...PRODUCT_STAGE, mcpServers: {}, hooks: true },
        },
      ],
      [
        "the pull request is from someone else",
        {
          snapshots: [
            { ok: true, value: { ...OWN, authorId: "U_other" } },
          ] as const,
        },
      ],
    ])("reads with only the tools to read when %s", async (_case, options) => {
      const world = setUp({ ...SHARED, ...options });

      await world.start();

      expect(world.requests[0]?.expected.tools).toEqual([
        "Read",
        "Grep",
        "Glob",
      ]);
    });
  });

  test("asks whether the code may run with the servers of the read, in the text, and denies every call", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect([
      world.requests[1]?.jsonSchema,
      world.requests[1]?.expected.mcpServers,
      world.requests[1]?.denyToolCalls,
    ]).toEqual([null, ["afk-github"], true]);
  });

  describe("when the product extension has hooks", () => {
    const HOOKED = {
      run: WITH_EXTENSION,
      productStage: { ...PRODUCT_STAGE, hooks: true },
    } as const;

    test("asks for the decision and the report with no tool, in the shape", async () => {
      const world = setUp({
        ...HOOKED,
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect(
        [world.requests[1], world.requests[3]].map((request) => [
          request?.expected.tools,
          request?.expected.mcpServers,
          request?.jsonSchema,
        ]),
      ).toEqual([
        [[], [], REVIEW_TRIAGE_FORMAT.jsonSchema],
        [[], [], REVIEW_REPORT_FORMAT.jsonSchema],
      ]);
    });

    test("uses the text of the new answer before the text of the read", async () => {
      const world = setUp({
        ...HOOKED,
        outcomes: [
          READ,
          completed(UNSAFE),
          completed(null, "first"),
          completed(null, "second"),
        ],
      });

      await world.start();

      expect(world.latest().reviewReport).toMatchObject({
        unstructured: true,
        summary: "second",
      });
    });
  });

  test("runs the commands of the setup in order, after the decision", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.commands).toEqual(["bun install", "bun run build"]);
  });

  test("moves through the phases preparing, implementing, verifying and reporting", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(
      world.updates.flatMap((changes) =>
        changes.phase === undefined ? [] : [changes.phase],
      ),
    ).toEqual(["preparing", "implementing", "verifying", "reporting"]);
  });

  test("writes the phases that the review pattern declares, with the run", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(
      world.updates.flatMap((changes) =>
        changes.phase === undefined ? [] : [changes.phase],
      ),
    ).toEqual([...declaredPhases("review")]);
  });

  test("records implementing for the read and the decision, verifying for the run and reporting for the report", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests.map((request) => request.launchLabel)).toEqual([
      "implementing",
      "implementing",
      "verifying",
      "reporting",
    ]);
  });

  test("writes in the record of the run that the code was run before it runs", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.settled).toEqual([{ executed: true, stopReason: null }]);
  });

  test("runs the code with the tools of the ordinary run and the prompt for it", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect([world.requests[2]?.readOnly, world.requests[2]?.prompt]).toEqual([
      false,
      EXECUTE_PROMPT,
    ]);
  });

  test("gives the run of the code the checks of the configuration", async () => {
    const world = setUp({
      startConfig: {
        kind: "present",
        config: { ...CONFIG, checks: CHECKS },
      },
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[2]?.prompt).toBe(EXECUTE_PROMPT_WITH_CHECKS);
  });

  test("writes a report that says the code was run", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      outcome: "reviewed",
      mode: "executing",
      executed: true,
      stopReason: null,
    });
  });

  test("does not run the code when the decision says no", async () => {
    const world = setUp({
      outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
    });

    await world.start();

    expect([world.commands, world.requests]).toEqual([
      [],
      [
        expect.objectContaining({ readOnly: true }),
        expect.objectContaining({
          denyToolCalls: true,
          expected: expect.objectContaining({
            tools: ["Read", "Grep", "Glob"],
          }),
        }),
        expect.objectContaining({
          denyToolCalls: true,
          expected: expect.objectContaining({
            tools: ["Read", "Grep", "Glob"],
          }),
        }),
      ],
    ]);
  });

  test("writes the reason why the code was not run in the record and in the report", async () => {
    const world = setUp({
      outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
    });

    await world.start();

    expect([world.settled, world.latest().reviewReport]).toEqual([
      [{ executed: false, stopReason: UNSAFE.reason }],
      expect.objectContaining({
        outcome: "stopped",
        executed: false,
        stopReason: UNSAFE.reason,
      }),
    ]);
  });

  test("fences the reason in the prompt of the report", async () => {
    const world = setUp({
      outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[2]?.prompt).toContain(
      `<review-stop-reason-${NONCE}>\n${UNSAFE.reason}\n</review-stop-reason-${NONCE}>`,
    );
  });

  test("asks once more when the decision is not in the shape", async () => {
    const world = setUp({
      outcomes: [
        READ,
        completed({ safeToExecute: "yes" }),
        completed(SAFE),
        completed(null),
        REPORT_ANSWER,
      ],
    });

    await world.start();

    expect(world.settled).toEqual([{ executed: true, stopReason: null }]);
  });

  test("does not run the code when the decision cannot be read twice", async () => {
    const world = setUp({
      outcomes: [READ, completed(null), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect([world.commands, world.settled]).toEqual([
      [],
      [
        {
          executed: false,
          stopReason:
            "動かしてよいかの判断を読めなかったので、コードを動かしませんでした",
        },
      ],
    ]);
  });

  test("does not run the code when a command of the setup fails, and says so", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), REPORT_ANSWER],
      commandsFail: true,
    });

    await world.start();

    expect([world.commands, world.settled]).toEqual([
      ["bun install"],
      [
        {
          executed: false,
          stopReason:
            "setup のコマンドが通らなかったので、コードを動かしませんでした",
        },
      ],
    ]);
  });

  test.each([
    [
      "during the setup",
      { sandboxFails: true, outcomes: [READ, completed(SAFE), REPORT_ANSWER] },
      false,
    ],
    [
      "while the agent runs the code",
      { outcomes: [READ, completed(SAFE), SANDBOX_LOST, REPORT_ANSWER] },
      true,
    ],
  ] as const)(
    "goes on to the report when the sandbox fails %s",
    async (_case, options, executed) => {
      const world = setUp(options);

      await world.start();

      expect([
        world.settled.at(-1),
        world.statuses.map((status) => status.to),
      ]).toEqual([
        {
          executed,
          stopReason: "VM を使えなくなったので、コードを動かすのをやめました",
        },
        ["reported"],
      ]);
    },
  );

  test("fails when the agent runs out of money while it runs the code", async () => {
    const world = setUp({
      outcomes: [
        READ,
        completed(SAFE),
        { ...SANDBOX_LOST, kind: "budget_exceeded" },
      ],
    });

    await world.start();

    expect(world.latest().failureKind).toBe("budget_exceeded");
  });

  test("goes on to the report when the setup fails", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), REPORT_ANSWER],
      commandsFail: true,
    });

    await world.start();

    expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
  });

  describe("the change summary of a review", () => {
    const TRUNK: PullRequestSnapshot = { ...OWN, baseRefName: "trunk" };
    const DIFF: readonly TreeDiffEntry[] = [
      {
        status: "M",
        path: "package.json",
        oldMode: "100644",
        newMode: "100644",
        oldOid: null,
        newOid: null,
        added: 2,
        deleted: 1,
      },
      {
        status: "A",
        path: "src/cache.ts",
        oldMode: "000000",
        newMode: "100644",
        oldOid: null,
        newOid: null,
        added: 10,
        deleted: 0,
      },
    ];
    const RANGE = { mergeBase: MERGE_BASE, diff: DIFF };
    const SUMMARY: ChangeSummary = {
      fileCount: 2,
      addedLines: 12,
      deletedLines: 1,
      binaryFileCount: 0,
      productionLines: 13,
      flags: [{ kind: "dependencies", count: 1 }],
    };

    // 関数を持たない、エージェントへの依頼の中身。
    function promptsOf(requests: readonly AgentRequest[]) {
      return requests.map(({ onInit: _onInit, ...rest }) => rest);
    }

    // 変更の要約を除いた、実行への書き込み。
    function withoutSummary(updates: readonly RunChanges[]) {
      return updates
        .map(({ changeSummary: _changeSummary, ...rest }) => rest)
        .filter((rest) => Object.keys(rest).length > 0);
    }

    test("is written on the run from the diff between the merge base and the head", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
      });

      await world.start();

      expect(world.latest().changeSummary).toEqual(SUMMARY);
    });

    describe("when the range changes the version of a dependency", () => {
      const TREES = {
        [MERGE_BASE]: { "package.json": manifestWith("^4.13.23") },
        [HEAD]: { "package.json": manifestWith("^5.0.1") },
      };

      test("hands what the registry says to the review", async () => {
        const manifest = (version: string, keys: readonly string[]) => ({
          version,
          publishedAt: null,
          deprecated: null,
          engines: new Map(),
          entries: keys.map((key) => ({ key, blocked: false })),
          peers: new Map(),
        });
        const world = setUp({
          snapshots: [{ ok: true, value: TRUNK }],
          range: RANGE,
          trees: TREES,
          readRecord: async () => ({
            kind: "found",
            versions: [
              manifest("4.13.23", [".", "./vercel"]),
              manifest("5.0.1", ["."]),
            ],
            latest: null,
          }),
        });

        await world.start();

        expect(world.requests[0]?.prompt).toContain(
          "後の版で開いていない入口: hono/vercel",
        );
      });

      test("goes on without the registry and tells that it could not be read", async () => {
        const world = setUp({
          snapshots: [{ ok: true, value: TRUNK }],
          range: RANGE,
          trees: TREES,
          readRecord: async () => ({ kind: "unknown", reason: "network" }),
        });

        await world.start();

        expect([
          world.requests[0]?.prompt.includes(
            "[hono] レジストリから確かめられなかった（接続できなかった）",
          ),
          world.statuses.at(-1)?.to,
        ]).toEqual([true, "reported"]);
      });
    });

    test("asks to check the screens when the range changes the code of a screen", async () => {
      const [first] = DIFF;
      if (first === undefined) throw new Error("no diff");
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: {
          ...RANGE,
          diff: [...DIFF, { ...first, path: "src/client/settings.tsx" }],
        },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain("- `ui`: 使う人です");
    });

    test("does not ask to check the screens when the range keeps them", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
      });

      await world.start();

      expect(world.requests[0]?.prompt).not.toContain("- `ui`");
    });

    test("is written for a pull request from a fork in the same way", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: { ...TRUNK, isCrossRepository: true } }],
        range: RANGE,
      });

      await world.start();

      expect(world.latest().changeSummary).toEqual(SUMMARY);
    });

    test("is written before the preparation is recorded", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
      });

      await world.start();

      expect(world.events.indexOf("summary")).toBeLessThan(
        world.events.indexOf("record"),
      );
    });

    test("does not fetch the base branch, whatever it is", async () => {
      const world = setUp({
        snapshots: [
          { ok: true, value: { ...TRUNK, baseRefName: "release/1.x" } },
        ],
        range: RANGE,
      });

      await world.start();

      expect(world.syncs).toEqual([undefined]);
    });

    test.each<[string, Partial<Parameters<typeof setUp>[0]>]>([
      [
        "the name of the base branch is unknown",
        {
          snapshots: [{ ok: true, value: { ...TRUNK, baseRefName: null } }],
          range: RANGE,
        },
      ],
      [
        "the base branch is not the default branch",
        {
          snapshots: [
            { ok: true, value: { ...TRUNK, baseRefName: "release/1.x" } },
          ],
          range: RANGE,
        },
      ],
      [
        "there is no merge base",
        {
          snapshots: [{ ok: true, value: TRUNK }],
        },
      ],
      [
        "the diff cannot be read",
        {
          snapshots: [{ ok: true, value: TRUNK }],
          range: { ...RANGE, diffFails: true },
        },
      ],
      [
        "the write fails",
        {
          snapshots: [{ ok: true, value: TRUNK }],
          range: RANGE,
          summaryWriteFails: true,
        },
      ],
    ])("is not written when %s", async (_case, options) => {
      const world = setUp(options);

      await world.start();

      expect(world.latest().changeSummary).toBeUndefined();
    });

    test("records the range of the changes after the record of the run", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
      });

      await world.start();

      expect([
        world.changesRecorded,
        world.events.indexOf("recordChanges") > world.events.indexOf("record"),
      ]).toEqual([
        [{ base: MERGE_BASE, files: ["package.json", "src/cache.ts"] }],
        true,
      ]);
    });

    test("records no range when the base branch is not the default branch", async () => {
      const world = setUp({
        snapshots: [
          { ok: true, value: { ...TRUNK, baseRefName: "release/1.x" } },
        ],
        range: RANGE,
      });

      await world.start();

      expect(world.changesRecorded).toEqual([null]);
    });

    test("is not logged when the base branch is not the default branch", async () => {
      const world = setUp({
        snapshots: [
          { ok: true, value: { ...TRUNK, baseRefName: "release/1.x" } },
        ],
        range: RANGE,
      });

      await world.start();

      expect(world.logged).toEqual([]);
    });

    test.each<[string, Partial<Parameters<typeof setUp>[0]>, string]>([
      [
        "the diff cannot be read",
        {
          snapshots: [{ ok: true, value: TRUNK }],
          range: { ...RANGE, diffFails: true },
        },
        "Failed to read the change summary of review run run-1:",
      ],
      [
        "the write fails",
        {
          snapshots: [{ ok: true, value: TRUNK }],
          range: RANGE,
          summaryWriteFails: true,
        },
        "Failed to write the change summary of review run run-1:",
      ],
    ])("is logged when %s", async (_case, options, message) => {
      const world = setUp(options);

      await world.start();

      expect(world.logged.map(([logged]) => logged)).toEqual([message]);
    });

    test("still reaches the report when the write fails", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
        summaryWriteFails: true,
      });

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
    });

    test("stops the flow without recording the preparation when the run is stopped during the read", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
        stopsWhileReading: true,
      });

      await world.start();

      expect(world.recorded).toEqual([]);
    });

    test("writes no summary when the run is stopped during the read", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
        stopsWhileReading: true,
      });

      await world.start();

      expect(world.latest().changeSummary).toBeUndefined();
    });

    test("leaves the review as it is when the diff cannot be read", async () => {
      const without = setUp({ snapshots: [{ ok: true, value: TRUNK }] });
      const failing = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: { ...RANGE, diffFails: true },
      });

      await without.start();
      await failing.start();

      expect({
        updates: withoutSummary(failing.updates),
        events: failing.events,
        requests: promptsOf(failing.requests),
        recorded: failing.recorded,
        statuses: failing.statuses,
        commands: failing.commands,
      }).toEqual({
        updates: withoutSummary(without.updates),
        events: without.events,
        requests: promptsOf(without.requests),
        recorded: without.recorded,
        statuses: without.statuses,
        commands: without.commands,
      });
    });

    test("leaves the review as it is when it is written", async () => {
      const without = setUp({ snapshots: [{ ok: true, value: TRUNK }] });
      const written = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: RANGE,
      });

      await without.start();
      await written.start();

      expect({
        updates: withoutSummary(written.updates),
        requests: promptsOf(written.requests),
        recorded: written.recorded,
        statuses: written.statuses,
        commands: written.commands,
      }).toEqual({
        updates: withoutSummary(without.updates),
        requests: promptsOf(without.requests),
        recorded: without.recorded,
        statuses: without.statuses,
        commands: without.commands,
      });
    });

    test("still reaches the report when the diff cannot be read", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: TRUNK }],
        range: { ...RANGE, diffFails: true },
      });

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
    });
  });
});

describe("a review that is about to run the code", () => {
  const CLOSED_REASON =
    "動かす前に PR が閉じられていたので、コードを動かしませんでした";
  const LABEL_GONE_REASON =
    "動かす前にこのプロダクトのラベルが PR に付いていなかったので、コードを動かしませんでした";
  const NOT_YOURS_REASON =
    "動かす前にラベルをあなたが付けたものと確認できなかったので、コードを動かしませんでした";
  const HEAD_MOVED_REASON =
    "動かす前に PR の先頭が動いていたので、コードを動かしませんでした";
  const UNCONFIRMED_REASON =
    "動かす前に PR とラベルを確認できなかったので、コードを動かしませんでした";

  // 準備では、PR が開いてラベルが付いている。コードを動かす前の読み直しだけが、`again` になる。
  // 動かさないときは、動かす頼みがないので、答えは、読む、判断、報告の順になる。
  async function stoppedBy(again: Options = {}) {
    const { snapshots, ...rest } = again;
    const world = setUp({
      outcomes: [READ, completed(SAFE), REPORT_ANSWER],
      ...rest,
      snapshots: snapshots ?? [{ ok: true, value: OWN }],
    });
    await world.start();
    return world;
  }

  test("reads the pull request again just before it runs the code", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(
      world.events.filter((event) => event === "readPullRequest"),
    ).toHaveLength(2);
  });

  test("runs the code when the pull request is open and the label of the viewer is still on it", async () => {
    const world = setUp({
      outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.settled).toEqual([{ executed: true, stopReason: null }]);
  });

  test.each([
    [
      "the pull request was closed",
      { ok: true, value: { ...OWN, state: "closed" } },
      CLOSED_REASON,
    ],
    [
      "the pull request was merged",
      { ok: true, value: { ...OWN, state: "merged" } },
      CLOSED_REASON,
    ],
    [
      "the label was taken off",
      { ok: true, value: { ...OWN, labels: [] } },
      LABEL_GONE_REASON,
    ],
    [
      "the label was applied by another user",
      {
        ok: true,
        value: {
          ...OWN,
          events: OWN.events.map((event) => ({
            ...event,
            actor: { kind: "user", id: "U_other" } as const,
          })),
        },
      },
      NOT_YOURS_REASON,
    ],
    [
      "the head of the pull request moved",
      { ok: true, value: { ...OWN, headSha: MOVED } },
      HEAD_MOVED_REASON,
    ],
    [
      "the pull request cannot be found",
      { ok: true, value: null },
      UNCONFIRMED_REASON,
    ],
    [
      "the pull request cannot be read",
      { ok: false, failure: "gh_network" },
      UNCONFIRMED_REASON,
    ],
  ] as const)(
    "does not run the code and says why when %s",
    async (_case, answer, reason) => {
      const world = await stoppedBy({
        snapshots: [{ ok: true, value: OWN }, answer],
      });

      expect([world.commands, world.settled]).toEqual([
        [],
        [{ executed: false, stopReason: reason }],
      ]);
    },
  );

  test("does not run the code when the item has no product to take the label from", async () => {
    const world = await stoppedBy({
      snapshots: [{ ok: true, value: OWN }],
      productIsGone: true,
    });

    expect(world.settled).toEqual([
      { executed: false, stopReason: UNCONFIRMED_REASON },
    ]);
  });

  test("does not run the code when the item lost its pull request in between", async () => {
    const world = await stoppedBy({ locationVanishes: true });

    expect(world.settled).toEqual([
      { executed: false, stopReason: UNCONFIRMED_REASON },
    ]);
  });

  test("looks for the label of the product, not the one of the factory", async () => {
    const world = await stoppedBy({ labelPrefix: "review" });

    expect(world.settled).toEqual([
      { executed: false, stopReason: LABEL_GONE_REASON },
    ]);
  });
});

describe("a review that resumes", () => {
  // 前の版が作った作業のフォルダには、PR の先頭が残っている。
  test("writes no patch of a worktree that it cannot use", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      worktreeExists: false,
    });

    await world.start();

    expect([
      world.latest().failureKind,
      world.inspected.filter((name) => name === "writePatch"),
    ]).toEqual(["worktree_missing", []]);
  });

  test("keeps the text of the run of the code when its report cannot be read", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      outcomes: [
        completed(null, "ran again"),
        completed({ findings: [] }),
        completed({ findings: [] }),
      ],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      unstructured: true,
      summary: "ran again",
    });
  });

  test("keeps the text of the run of the code that puts the output of a command in a block", async () => {
    const ran = "Ran the tests.\n```\n3 pass\n0 fail\n```\nAll passed.";
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      outcomes: [
        completed(null, ran),
        completed({ findings: [] }),
        completed({ findings: [] }),
      ],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      unstructured: true,
      summary: ran,
    });
  });

  test("does not use the text of the run of the code that has a report it cannot read as the report", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      outcomes: [
        completed(null, 'Done.\n```json\n{"summary":1}\n```'),
        completed({ findings: [] }),
        completed({ findings: [] }),
      ],
    });

    await world.start();

    expect(world.latest()).toMatchObject({
      result: "failed",
      failureKind: "no_result",
    });
  });

  const record = (
    overrides: Partial<PullRequestReviewRecord> = {},
  ): PullRequestReviewRecord => ({
    id: "review-1",
    pullRequestId: "PR_1",
    runId: "run-1",
    headSha: HEAD,
    viewerLogin: "me",
    configSha: SHA,
    mode: "executing",
    allowedMode: overrides.mode ?? "executing",
    trigger: "label",
    draftPolicy: "others",
    previous: null,
    reads: NO_READS,
    changes: null,
    diffRead: [],
    createdAt: NOW,
    ...NOT_EXECUTED,
    ...overrides,
  });

  describe("when the settings chose a model that can only read", () => {
    test("runs no code when the model was chosen before the reading began", async () => {
      const world = setUp({
        ...READS_ONLY,
        run: pausedAt("implementing", null),
        record: record(),
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect([
        world.requests.map((request) => request.readOnly),
        world.latest().reviewReport?.mode,
        world.modesChanged,
      ]).toEqual([[true, true], "read_only", ["read_only"]]);
    });

    test("runs no code when the run stopped at the code without a session", async () => {
      const world = setUp({
        ...READS_ONLY,
        run: pausedAt("verifying", null),
        record: record(),
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect([
        world.requests.map((request) => request.readOnly),
        world.commands,
      ]).toEqual([[true, true], []]);
    });

    test("does not read the checks again for a reading that codex began", async () => {
      const world = setUp({
        ...READS_ONLY,
        run: pausedAt("implementing", "session-1"),
        record: record({ mode: "read_only", allowedMode: "executing" }),
        previousLaunch: { toolSet: "read", requestedModel: "gpt-6-luna" },
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect(
        world.events.filter((event) => event.startsWith("readHeadChecks")),
      ).toEqual([]);
    });

    test("runs the code again when the model was changed back before the reading began", async () => {
      const world = setUp({
        run: pausedAt("implementing", null),
        record: record({ mode: "read_only", allowedMode: "executing" }),
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect([world.latest().reviewReport?.mode, world.modesChanged]).toEqual([
        "executing",
        ["executing"],
      ]);
    });

    test("runs the code when codex can, and the reading has not begun", async () => {
      const world = setUp({
        ...CODEX_RUNS,
        run: pausedAt("implementing", null),
        record: record({ mode: "read_only", allowedMode: "executing" }),
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect(world.latest().reviewReport?.mode).toBe("executing");
    });

    // 読むだけの決まりで頼んだ会話を、途中で変えないため。
    test("goes on reading when it began so, even if codex can run the code", async () => {
      const world = setUp({
        ...CODEX_RUNS,
        run: pausedAt("implementing", "session-1"),
        record: record({ mode: "read_only", allowedMode: "executing" }),
        previousLaunch: { toolSet: "read", requestedModel: "gpt-6-luna" },
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect([
        world.latest().reviewReport?.readOnlyReason,
        world.modesChanged,
      ]).toEqual(["model_only_reads", []]);
    });

    test("does not write the mode again for a review that goes on as it began", async () => {
      const world = setUp({
        ...READS_ONLY,
        run: pausedAt("implementing", "session-1"),
        record: record({ mode: "read_only", allowedMode: "executing" }),
        previousLaunch: { toolSet: "read", requestedModel: "gpt-6-luna" },
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect([
        world.latest().reviewReport?.readOnlyReason,
        world.modesChanged,
      ]).toEqual(["model_only_reads", []]);
    });

    test("still runs the code of a review that another model began", async () => {
      const world = setUp({
        ...READS_ONLY,
        run: pausedAt("implementing", "session-1"),
        record: record(),
        previousLaunch: { toolSet: "read", requestedModel: "opus" },
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect(world.latest().reviewReport).toMatchObject({
        mode: "executing",
        executed: true,
      });
    });
  });

  describe("of a repository that needs Docker", () => {
    const SERVICES_FAILED =
      "サービスを起動するコマンドが通らなかったので、コードを動かすのをやめました";
    const DOCKER: RepoConfigRead = {
      kind: "present",
      config: {
        ...CONFIG,
        requires: ["docker"],
        services: ["docker compose up"],
      },
    };
    const opensOf = (world: ReturnType<typeof setUp>) =>
      world.events.filter((event) => event.startsWith("open "));
    const placesOf = (world: ReturnType<typeof setUp>) =>
      new Set(world.requests.map(({ place }) => place.kind));
    const placeKindsOf = (world: ReturnType<typeof setUp>) =>
      world.updates.flatMap(({ placeKind }) => placeKind ?? []);

    // 会話は、始めた場所でしか続けられない。
    test("reads and runs the code in one sandbox", async () => {
      const world = setUp({
        startConfig: DOCKER,
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect([opensOf(world), placesOf(world), world.commands]).toEqual([
        ["open run-1 new"],
        new Set(["sandbox"]),
        ["docker compose up", "bun install", "bun run build"],
      ]);
      expect(placeKindsOf(world)).toEqual(["sandbox"]);
    });

    test("opens no sandbox to read only", async () => {
      const world = setUp({
        startConfig: DOCKER,
        snapshots: [{ ok: true, value: { ...OWN, isCrossRepository: true } }],
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect([opensOf(world), placesOf(world)]).toEqual([[], new Set(["mac"])]);
      expect(placeKindsOf(world)).toEqual(["mac"]);
    });

    // codex は、まだ VM の中で動かせない。
    test("opens no sandbox for a model of codex", async () => {
      const world = setUp({
        ...READS_ONLY,
        startConfig: DOCKER,
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect([
        opensOf(world),
        world.latest().reviewReport?.readOnlyReason,
      ]).toEqual([[], "model_only_reads"]);
    });

    test("does not run the code when a service does not start", async () => {
      const world = setUp({
        startConfig: DOCKER,
        commandsFail: true,
        outcomes: [READ, completed(SAFE), REPORT_ANSWER],
      });

      await world.start();

      expect([world.commands, world.settled, world.logged]).toEqual([
        ["docker compose up"],
        [{ executed: false, stopReason: SERVICES_FAILED }],
        [
          [
            "docker compose up failed when review run run-1 was about to run the code:",
            new Error("failed"),
          ],
        ],
      ]);
    });

    // 一時停止の前に、PR のコードを動かし始めている。
    test("still says that the code was run when a service does not start again", async () => {
      const world = setUp({
        startConfig: DOCKER,
        sandboxKept: true,
        commandsFail: true,
        run: pausedAt("verifying", "session-1"),
        record: record({ executed: true }),
        outcomes: [REPORT_ANSWER],
      });

      await world.start();

      expect(world.settled).toEqual([
        { executed: true, stopReason: SERVICES_FAILED },
      ]);
    });

    test("goes on in the same sandbox, with its services but without the setup", async () => {
      const world = setUp({
        startConfig: DOCKER,
        sandboxKept: true,
        run: pausedAt("verifying", "session-1"),
        record: record({ executed: true }),
        outcomes: [completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect([opensOf(world), world.commands]).toEqual([
        ["open run-1 resume"],
        ["docker compose up"],
      ]);
    });

    test("opens no sandbox to go on with a review that only reads", async () => {
      const world = setUp({
        startConfig: DOCKER,
        run: pausedAt("implementing", "session-1"),
        record: record({ mode: "read_only" }),
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect(opensOf(world)).toEqual([]);
      expect(placeKindsOf(world)).toEqual(["mac"]);
    });
  });

  test("does not read the pull request again or take the head again", async () => {
    const world = setUp({
      run: pausedAt("implementing", "session-1"),
      record: record(),
      outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
    });

    await world.start();

    expect([world.fetched, world.events.includes("readPullRequest")]).toEqual([
      [],
      false,
    ]);
  });

  // 失敗したジョブが1つある CI の結果と、そのログ。
  const FAILED_WITH_LOG = {
    headChecks: {
      ok: true,
      value: {
        ...CI_DONE,
        checks: [
          {
            name: "e2e",
            outcome: "failure",
            job: { id: 9, runId: 1, startedAt: null, completedAt: null },
          },
        ],
      },
    },
    jobLogs: {
      9: { ok: true, value: { steps: [], text: "(fail) opens the list" } },
    },
  } as const satisfies Options;
  const ciReads = (world: ReturnType<typeof setUp>) =>
    world.events.filter((event) => /^read(HeadChecks|JobLog)/.test(event));

  test.each([
    ["reading without a session", "implementing", null, "read_only", false],
    [
      "reading before the code",
      "implementing",
      "session-1",
      "executing",
      false,
    ],
    [
      "before the code began to run",
      "verifying",
      "session-1",
      "executing",
      false,
    ],
    [
      "running the code without a session",
      "verifying",
      null,
      "executing",
      true,
    ],
  ] as const)(
    "reads the checks and the logs once more when it stopped %s",
    async (_case, phase, sessionId, mode, executed) => {
      const world = setUp({
        ...FAILED_WITH_LOG,
        run: pausedAt(phase, sessionId),
        record: record({ mode, executed }),
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect(ciReads(world)).toEqual([
        "readHeadChecks",
        `readJobLog ${RUN.repository} 9`,
      ]);
    },
  );

  test.each([
    ["reading only", "implementing", "read_only", false],
    ["running the code", "verifying", "executing", true],
    ["at the report", "reporting", "executing", true],
    ["at the report without the code", "reporting", "read_only", false],
  ] as const)(
    "does not read the checks again when it goes on in its session %s",
    async (_case, phase, mode, executed) => {
      const world = setUp({
        ...FAILED_WITH_LOG,
        run: pausedAt(phase, "session-1"),
        record: record({ mode, executed }),
        outcomes: [READ, REPORT_ANSWER],
      });

      await world.start();

      expect(ciReads(world)).toEqual([]);
    },
  );

  test("hands the log to the run of the code that starts in a new session", async () => {
    const world = setUp({
      ...FAILED_WITH_LOG,
      run: pausedAt("verifying", null),
      record: record({ executed: true }),
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain("(fail) opens the list");
  });

  test.each([
    [
      "the triage refuses the code",
      { run: pausedAt("implementing", "session-1") },
      [READ, completed(UNSAFE), REPORT_ANSWER],
    ],
    [
      "the setup fails",
      { run: pausedAt("verifying", "session-1"), commandsFail: true },
      [REPORT_ANSWER],
    ],
    [
      "the label is gone and there is no session",
      {
        run: pausedAt("verifying", null),
        snapshots: [{ ok: true, value: { ...OWN, labels: [] } }],
      },
      [REPORT_ANSWER],
    ],
  ] as const)(
    "hands the checks and the log to the report when no other prompt held them because %s",
    async (_case, options, outcomes) => {
      const world = setUp({
        ...FAILED_WITH_LOG,
        ...options,
        record: record(),
        outcomes,
      });

      await world.start();

      const prompt = world.requests.at(-1)?.prompt ?? "";
      expect([
        prompt.includes("[failure] e2e"),
        prompt.includes("(fail) opens the list"),
      ]).toEqual([true, true]);
    },
  );

  test("hands the log only once when the report is asked for again", async () => {
    const world = setUp({
      ...FAILED_WITH_LOG,
      run: pausedAt("implementing", "session-1"),
      record: record(),
      outcomes: [
        READ,
        completed(UNSAFE),
        completed(null, "text"),
        REPORT_ANSWER,
      ],
    });

    await world.start();

    expect(
      world.requests
        .slice(-2)
        .map(({ prompt }) => [
          prompt.includes("前の答えは、決まった形ではありませんでした。"),
          prompt.includes("[failure] e2e"),
          prompt.includes("(fail) opens the list"),
        ]),
    ).toEqual([
      [false, true, true],
      [true, false, false],
    ]);
  });

  test("does not repeat the log in the report when the first prompt held it", async () => {
    const world = setUp({
      ...FAILED_WITH_LOG,
      run: pausedAt("implementing", null),
      record: record(),
      outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests.at(-1)?.prompt).not.toContain(
      "(fail) opens the list",
    );
  });

  test("does not repeat the log in the report when the prompt of the code held it", async () => {
    const world = setUp({
      ...FAILED_WITH_LOG,
      run: pausedAt("verifying", "session-1"),
      record: record(),
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests.at(-1)?.prompt).not.toContain(
      "(fail) opens the list",
    );
  });

  test("hands no checks to the report when the checks read again have no failure", async () => {
    const world = setUp({
      run: pausedAt("implementing", "session-1"),
      record: record(),
      outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests.at(-1)?.prompt).not.toContain("<ci-checks-");
  });

  test("records that a check failed when the checks were read again", async () => {
    const world = setUp({
      ...FAILED_WITH_LOG,
      run: pausedAt("implementing", null),
      record: record({ mode: "read_only" }),
    });

    await world.start();

    expect(world.latest().reviewReport?.ciFailed).toBe(true);
  });

  test.each<[string, GithubAnswer<HeadChecks | null>]>([
    ["cannot be read", { ok: false, failure: "gh_timeout" }],
    [
      "are of a head that moved during the pause",
      { ok: true, value: { ...CI_DONE, headSha: MOVED } },
    ],
  ])(
    "still reviews, without the result of the CI, when the checks %s",
    async (_case, headChecks) => {
      const world = setUp({
        headChecks,
        run: pausedAt("implementing", null),
        record: record({ mode: "read_only" }),
      });

      await world.start();

      expect([
        world.requests[0]?.prompt.includes(
          "CI の結果は、この頼みでは渡せません。",
        ),
        world.latest().result,
      ]).toEqual([true, "succeeded"]);
    },
  );

  test("continues the read in the same session", async () => {
    const world = setUp({
      run: pausedAt("implementing", "session-1"),
      record: record({ mode: "read_only" }),
    });

    await world.start();

    expect(world.requests[0]?.prompt).toBe(REVIEW_CONTINUE_PROMPT);
  });

  test("asks for the read again when there is no session yet", async () => {
    const world = setUp({
      run: pausedAt("implementing", null),
      record: record({ mode: "read_only" }),
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain("PR #31 のレビューです");
  });

  test("asks to check the screens again when the recorded range changes them", async () => {
    const world = setUp({
      run: pausedAt("implementing", null),
      record: record({
        mode: "read_only",
        changes: { base: "b".repeat(40), files: ["src/App.vue"] },
      }),
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain("- `ui`: 使う人です");
  });

  test("hands the facts of the dependencies again without asking the registry", async () => {
    const base = "9".repeat(40);
    const world = setUp({
      run: pausedAt("implementing", null),
      record: record({ changes: { base, files: ["package.json"] } }),
      trees: {
        [base]: { "package.json": manifestWith("^4.13.23") },
        [HEAD]: { "package.json": manifestWith("^5.0.1") },
      },
    });

    await world.start();

    const prompt = world.requests[0]?.prompt ?? "";
    expect([
      world.asked,
      prompt.includes("違う版に固定している: 4.13.23"),
      prompt.includes("再開した実行なので、レジストリで確かめていない"),
    ]).toEqual([[], true, true]);
  });

  test("hands the original request again when there is no session yet", async () => {
    const world = setUp({
      run: pausedAt("implementing", null),
      record: record(),
      readOriginRequest: () => ORIGIN_REQUEST,
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(ORIGIN_REQUEST.description);
  });

  test("hands the mockup of the original design as a file that may be read", async () => {
    const world = setUp({
      run: pausedAt("implementing", null),
      record: record(),
      readOriginRequest: () => WITH_MOCKUP,
    });

    await world.start();

    const path = "/data/runs/run-1/mockup.html";
    expect([
      world.requests[0]?.prompt.includes(path),
      world.requests[0]?.readableFiles,
    ]).toEqual([true, [path]]);
  });

  test("hands the captured screens of the head as files that may be read", async () => {
    const world = setUp({
      run: pausedAt("implementing", null),
      record: record(),
      readOriginRequest: () => WITH_SCREENS,
      screenshotFiles: createFakeScreenshotFiles({ images: ["1-wide.png"] }),
    });

    await world.start();

    const path = "/data/runs/run-1/images/screens/1-wide.png";
    expect([
      world.requests[0]?.prompt.includes(path),
      world.requests[0]?.readableFiles,
    ]).toEqual([true, ["/data/runs/run-1/mockup.html", path]]);
  });

  test("does not repeat the original request in the same session", async () => {
    const world = setUp({
      run: pausedAt("implementing", "session-1"),
      record: record(),
      readOriginRequest: () => ORIGIN_REQUEST,
    });

    await world.start();

    expect(
      world.requests.some(({ prompt }) =>
        prompt.includes(ORIGIN_REQUEST.description),
      ),
    ).toBe(false);
  });

  test("keeps the mode that the preparation decided", async () => {
    const world = setUp({
      run: pausedAt("implementing", "session-1"),
      record: record({ mode: "read_only" }),
      snapshots: [{ ok: true, value: OWN }],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      mode: "read_only",
      headSha: HEAD,
    });
  });

  test("runs the setup again and the code when it stopped before it began to run", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: false }),
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect([world.commands, world.requests[0]?.prompt]).toEqual([
      ["bun install", "bun run build"],
      EXECUTE_PROMPT,
    ]);
  });

  test("writes the report from the answer of the continued run of the code, with no report call", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      outcomes: [inText(completed(ANSWER))],
    });

    await world.start();

    expect([
      world.requests.map((request) => request.launchLabel),
      world.latest().reviewReport,
    ]).toMatchObject([
      ["verifying"],
      { executed: true, summary: ANSWER.summary },
    ]);
  });

  test("asks the run of the code for the verdicts of the previous findings that the record kept", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ previous: { reviewId: "review-0", shown: 2 } }),
      outcomes: [inText(completed(ANSWER))],
    });

    await world.start();

    expect(world.requests[0]?.prompt).toEndWith(
      reviewExecuteReportLines({
        previousFindings: 2,
        ciFailed: false,
        aspects: ["acceptance", "impact"],
      }).join("\n"),
    );
  });

  test("continues the run of the code without the setup when it had begun", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect([world.commands, world.requests[0]?.prompt]).toEqual([
      [],
      REVIEW_EXECUTE_CONTINUE_PROMPT,
    ]);
  });

  test("reads the pull request again before it goes on with the code that it had begun to run", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.events.includes("readPullRequest")).toBe(true);
  });

  test("stops the code that it had begun to run when the pull request was closed meanwhile", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: true }),
      snapshots: [{ ok: true, value: { ...OWN, state: "closed" } }],
      outcomes: [REPORT_ANSWER],
    });

    await world.start();

    expect(world.settled).toEqual([
      {
        executed: true,
        stopReason:
          "動かす前に PR が閉じられていたので、コードを動かしませんでした",
      },
    ]);
  });

  test("does not run the setup when the label was taken off during the pause", async () => {
    const world = setUp({
      run: pausedAt("verifying", "session-1"),
      record: record({ executed: false }),
      snapshots: [{ ok: true, value: { ...OWN, labels: [] } }],
      outcomes: [REPORT_ANSWER],
    });

    await world.start();

    expect(world.commands).toEqual([]);
  });

  test("runs the code from the start when it had begun but there is no session", async () => {
    const world = setUp({
      run: pausedAt("verifying", null),
      record: record({ executed: true }),
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[0]?.prompt).toBe(EXECUTE_PROMPT);
  });

  test("gives the checks to the resumed run of the code that has no session", async () => {
    const world = setUp({
      run: pausedAt("verifying", null),
      record: record({ executed: true }),
      startConfig: {
        kind: "present",
        config: { ...CONFIG, checks: CHECKS },
      },
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[0]?.prompt).toBe(EXECUTE_PROMPT_WITH_CHECKS);
  });

  test("tells the resumed run of the code without a session that no setup was run when there is no configuration file", async () => {
    const world = setUp({
      run: pausedAt("verifying", null),
      record: record({ executed: true }),
      startConfig: { kind: "missing" },
      outcomes: [completed(null), REPORT_ANSWER],
    });

    await world.start();

    expect(world.requests[0]?.prompt).toBe(EXECUTE_PROMPT_WITHOUT_SETUP);
  });

  test("goes straight to the report when it stopped at the report", async () => {
    const world = setUp({
      run: pausedAt("reporting", "session-1"),
      record: record({
        executed: false,
        stopReason: "a stop reason",
      }),
      outcomes: [REPORT_ANSWER],
    });

    await world.start();

    expect([world.requests, world.latest().reviewReport]).toEqual([
      [
        expect.objectContaining({
          jsonSchema: REVIEW_REPORT_FORMAT.jsonSchema,
        }),
      ],
      expect.objectContaining({
        outcome: "stopped",
        stopReason: "a stop reason",
        executed: false,
      }),
    ]);
  });

  test.each([
    ["read", READ_TOOLS, true],
    ["work", ["Bash", "Edit", "Read"], false],
  ] as const)(
    "writes the report with the tools of the last launch before the stop: %s",
    async (toolSet, tools, reads) => {
      const world = setUp({
        run: pausedAt("reporting", "session-1"),
        record: record({ executed: toolSet === "work" }),
        previousLaunch: { toolSet, requestedModel: null },
        outcomes: [REPORT_ANSWER],
      });

      await world.start();

      expect(
        world.requests.map((request) => [
          request.expected.tools,
          request.readOnly,
          request.denyToolCalls,
          request.jsonSchema,
        ]),
      ).toEqual([[tools, reads, true, null]]);
    },
  );

  test("keeps the tools that the read shared for the report, even when the version became too old", async () => {
    const world = setUp({
      run: pausedAt("reporting", "session-1"),
      record: record({ executed: true }),
      previousLaunch: { toolSet: "shared", requestedModel: null },
      repositoryStage: { mcpServers: {} },
      claudeVersion: "2.1.294",
      outcomes: [REPORT_ANSWER],
    });

    await world.start();

    expect(
      world.requests.map((request) => [
        request.expected.tools,
        request.sharesWorkTools,
        request.denyToolCalls,
      ]),
    ).toEqual([[["Bash", "Edit", "Read", "Grep", "Glob"], true, true]]);
  });

  test("writes the report with no tool when the model was changed while it was stopped", async () => {
    const world = setUp({
      run: pausedAt("reporting", "session-1"),
      record: record({ executed: false }),
      previousLaunch: { toolSet: "read", requestedModel: "opus" },
      settings: { reviewModel: "haiku" },
      outcomes: [REPORT_ANSWER],
    });

    await world.start();

    expect(
      world.requests.map((request) => [
        request.expected.tools,
        request.jsonSchema,
      ]),
    ).toEqual([[[], REVIEW_REPORT_FORMAT.jsonSchema]]);
  });

  test("reports the code that was run when it stopped at the report", async () => {
    const world = setUp({
      run: pausedAt("reporting", "session-1"),
      record: record({ executed: true }),
      outcomes: [REPORT_ANSWER],
    });

    await world.start();

    expect(world.latest().reviewReport).toMatchObject({
      outcome: "reviewed",
      executed: true,
    });
  });

  test("fails when there is no record of the preparation", async () => {
    const world = setUp({ run: pausedAt("implementing", "session-1") });

    await world.start();

    expect(world.latest().failureDetail).toContain(
      "no record of its preparation",
    );
  });

  test("fails when the item has no pull request", async () => {
    const world = setUp({
      run: pausedAt("implementing", "session-1"),
      record: record(),
      location: null,
    });

    await world.start();

    expect(world.latest().failureKind).toBe("agent_error");
  });
});

describe("the original request of the pull request", () => {
  test("is read for the pull request and handed to the read", async () => {
    const asked: [string, string][] = [];
    const world = setUp({
      readOriginRequest: (target, reviewItemId) => {
        asked.push([target.id, reviewItemId]);
        return ORIGIN_REQUEST;
      },
    });

    await world.start();

    expect(asked).toEqual([["PR_1", "item-1"]]);
    expect(world.requests[0]?.prompt).toContain(ORIGIN_REQUEST.description);
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    ["only reads", { snapshots: [{ ok: true, value: OTHER }] }],
    [
      "runs the code",
      {
        outcomes: [
          READ,
          completed(SAFE),
          inText(completed({ ...ANSWER, ranPrCode: true })),
        ],
      },
    ],
  ])(
    "gives the aspects of the design to every step of a review that %s",
    async (_case, options) => {
      const world = setUp({
        ...options,
        readOriginRequest: () => WITH_OPERATION,
      });

      await world.start();

      const asked = world.requests.filter(({ prompt }) =>
        prompt.includes("`aspect`(観点)"),
      );
      expect([
        world.requests[0]?.prompt.includes("- `operation`: "),
        asked.map(({ prompt }) => prompt.includes("`operation` のどれか")),
        world.latest().reviewReport?.aspects,
      ]).toEqual([
        true,
        [true],
        ["acceptance", "impact", "design", "operation"],
      ]);
    },
  );

  test("is handed to a re-review, which has a new session", async () => {
    const world = setUp({
      rereview: { trigger: "relabel", replies: [], previous: null },
      readOriginRequest: () => ORIGIN_REQUEST,
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(ORIGIN_REQUEST.description);
  });

  test("is left out when the records cannot be read, and the review goes on", async () => {
    const world = setUp({
      readOriginRequest: () => {
        throw new Error("a broken row");
      },
    });

    await world.start();

    expect(world.requests[0]?.prompt).not.toContain("work-item-title");
    expect(world.logged.map(([message]) => message)).toContain(
      "Failed to read the original request of the pull request for review run run-1:",
    );
    expect(world.statuses.at(-1)?.to).toBe("reported");
  });
});

describe("the uses of the names that the pull request changed", () => {
  test("are searched in the head of the pull request and handed to the read", async () => {
    const world = setUp({
      snapshots: [{ ok: true, value: { ...OWN, baseRefName: "trunk" } }],
      range: {
        mergeBase: MERGE_BASE,
        diff: [
          {
            status: "M",
            path: "src/a.ts",
            oldMode: "100644",
            newMode: "100644",
            oldOid: null,
            newOid: null,
            added: 1,
            deleted: 0,
          },
        ],
      },
      textDiff: (from) =>
        `--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const from_${from} = 0;\n+const from_${from} = 1;\n`,
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      `from_${MERGE_BASE}: src/${HEAD}.ts:7`,
    );
  });
});

describe("reviewTargetOf", () => {
  test("returns the values that the preparation decided", () => {
    const review = {
      mode: "read_only",
      allowedMode: "read_only",
      headSha: HEAD,
      pullRequestNumber: 31,
      pullRequestId: "PR_1",
      viewerLogin: "me",
      readOnlyReason: "other_author",
      executed: false,
      stopReason: null,
      changedFiles: null,
      aspects: ["acceptance", "impact"],
      ci: { kind: "none" },
      facts: { dependencyUpdates: null, originRequest: null, nameUses: null },
    } as const;

    expect(reviewTargetOf({ review })).toBe(review);
  });

  test("fails when the run has no values of a review", () => {
    expect(() => reviewTargetOf({ review: null })).toThrow(
      "the review run has no review context",
    );
  });
});

describe("the preparation of a re-review", () => {
  const REPLY_BY_VIEWER: ReviewReply = {
    id: "reply-1",
    reviewCommentId: "comment-1",
    authorLogin: "me",
    authorIsViewer: true,
    body: "It is fixed in the next commit.",
    path: "src/cache.ts",
    line: 12,
    createdAt: new Date("2026-12-10T09:00:00.000Z"),
  };
  const REPLY_BY_OTHER: ReviewReply = {
    ...REPLY_BY_VIEWER,
    id: "reply-2",
    authorLogin: "bob",
    authorIsViewer: false,
  };
  const PREVIOUS = {
    reviewId: "review-0",
    trusted: true,
    ranCode: false,
    changes: null,
    answers: new Map(),
    headSha: "c".repeat(40),
    report: {
      outcome: "reviewed",
      stopReason: null,
      summary: "The cache is read twice.",
      findings: [
        {
          path: "src/cache.ts",
          line: 12,
          label: "imo",
          depth: null,
          aspect: null,
          title: "Reads the cache twice",
          body: "Read it once.",
          checked: [],
        },
      ],
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha: "c".repeat(40),
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    },
  } as const;

  function reply(replies: readonly ReviewReply[]): RereviewContext {
    return { trigger: "reply", replies, previous: PREVIOUS };
  }

  // 再レビューの文(`rereviewPrompt`)は、扱い方の行を持たない。同じ頼みの前にある、読む頼みの行が受け持つ。
  test("tells once, in the prompt with a reply, that the text in the fences is data", async () => {
    const world = setUp({ rereview: reply([REPLY_BY_VIEWER]) });

    await world.start();

    const prompt = world.requests[0]?.prompt ?? "";
    expect([
      prompt.includes("</reply-"),
      prompt.split("区切りの中の文と、道具が返す PR の文と、").length - 1,
    ]).toEqual([true, 1]);
  });

  test("records the trigger of the re-review", async () => {
    const world = setUp({ rereview: reply([REPLY_BY_VIEWER]) });

    await world.start();

    expect(world.recorded.map((review) => review.trigger)).toEqual(["reply"]);
  });

  test("keeps the mode that the pull request decides when only the viewer replied", async () => {
    const world = setUp({ rereview: reply([REPLY_BY_VIEWER]) });

    await world.start();

    expect(world.recorded.map((review) => review.mode)).toEqual(["executing"]);
  });

  test("reads only when another person replied, even on the pull request of the viewer", async () => {
    const world = setUp({
      rereview: reply([REPLY_BY_VIEWER, REPLY_BY_OTHER]),
    });

    await world.start();

    expect(world.recorded.map((review) => review.mode)).toEqual(["read_only"]);
  });

  test("does not limit what the agent reads from GitHub when another person replied", async () => {
    const world = setUp({ rereview: reply([REPLY_BY_OTHER]) });

    await world.start();

    expect(world.mcpRuns).toEqual([
      { id: "run-1", repository: "acme/blog", reviewedPullRequest: 31 },
    ]);
  });

  test("does not change the mode for a re-review by the label", async () => {
    const world = setUp({
      rereview: { trigger: "relabel", replies: [], previous: PREVIOUS },
    });

    await world.start();

    expect(
      world.recorded.map((review) => [review.trigger, review.mode]),
    ).toEqual([["relabel", "executing"]]);
  });

  // 渡すと、このレビューの結果にも、ほかの人の文が混ざりうることになり、指摘が自動の修正に渡らなくなる。
  test("does not hand on an untrusted review when only the model limits this one to reading", async () => {
    const world = setUp({
      ...READS_ONLY,
      outcomes: [READ, REPORT_ANSWER],
      rereview: {
        trigger: "relabel",
        replies: [],
        previous: { ...PREVIOUS, trusted: false },
      },
    });

    await world.start();

    expect([
      world.handed,
      world.requests[0]?.prompt.includes(PREVIOUS.report.summary),
    ]).toEqual([[null], false]);
  });

  test("asks for the first review with no previous review for a review by the label", async () => {
    const world = setUp();

    await world.start();

    expect(world.requests[0]?.prompt).not.toContain("再レビュー");
  });

  test("adds the previous review and the replies to the first request of a re-review", async () => {
    const world = setUp({ rereview: reply([REPLY_BY_VIEWER]) });

    await world.start();

    expect(world.requests[0]?.prompt).toContain(
      "It is fixed in the next commit.",
    );
  });

  test("does not add the previous findings to a request that may run the code when they cannot be trusted", async () => {
    const world = setUp({
      rereview: {
        trigger: "relabel",
        replies: [],
        previous: { ...PREVIOUS, trusted: false },
      },
    });

    await world.start();

    expect(world.requests[0]?.prompt).not.toContain("Reads the cache twice");
  });

  test("adds the previous findings to the first request of a re-review by the label", async () => {
    const world = setUp({
      rereview: { trigger: "relabel", replies: [], previous: PREVIOUS },
    });

    await world.start();

    expect(world.requests[0]?.prompt).toContain("Reads the cache twice");
  });

  describe("the verdicts on the previous findings", () => {
    const WITH_VERDICTS = completed({
      ...ANSWER,
      previous: [
        { index: 1, verdict: "fixed" },
        { index: 2, verdict: "not_fixed" },
      ],
    });
    // 前のレビューの結果を渡す、読むだけの再レビュー。
    const CARRIED = {
      snapshots: [{ ok: true, value: OTHER }],
      rereview: { trigger: "relabel", replies: [], previous: PREVIOUS },
    } as const;

    test("asks for the verdicts when the previous result was given to the agent", async () => {
      const world = setUp({
        ...CARRIED,
        outcomes: [READ, WITH_VERDICTS],
      });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "- `previous`(前の指摘の結果)",
      );
    });

    test("keeps the verdicts that the agent wrote, from the number it saw to a position from 0, with the previous review", async () => {
      const world = setUp({
        ...CARRIED,
        outcomes: [READ, WITH_VERDICTS],
      });

      await world.start();

      expect(world.latest().reviewReport?.previous).toEqual({
        reviewId: "review-0",
        verdicts: [{ index: 0, verdict: "fixed" }],
      });
    });

    test("does not ask for the verdicts of a first review", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: OTHER }],
        outcomes: [READ, WITH_VERDICTS],
      });

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("`previous`");
    });

    test("keeps no verdicts of a first review, even if the agent wrote some", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: OTHER }],
        outcomes: [READ, WITH_VERDICTS],
      });

      await world.start();

      expect(world.latest().reviewReport?.previous).toBeNull();
    });

    test("does not ask for the verdicts when the previous result was withheld from a run that may run the code", async () => {
      const world = setUp({
        rereview: {
          trigger: "relabel",
          replies: [],
          previous: { ...PREVIOUS, trusted: false },
        },
        outcomes: [READ, completed(SAFE), completed(null), WITH_VERDICTS],
      });

      await world.start();

      expect(world.requests[3]?.prompt).not.toContain("`previous`");
    });

    test("keeps no verdicts when the previous result was withheld from a run that may run the code", async () => {
      const world = setUp({
        rereview: {
          trigger: "relabel",
          replies: [],
          previous: { ...PREVIOUS, trusted: false },
        },
        outcomes: [READ, completed(SAFE), completed(null), WITH_VERDICTS],
      });

      await world.start();

      expect(world.latest().reviewReport?.previous).toBeNull();
    });

    test("asks for the verdicts of a run that may run the code when the previous result can be trusted", async () => {
      const world = setUp({
        rereview: { trigger: "relabel", replies: [], previous: PREVIOUS },
        outcomes: [READ, completed(SAFE), completed(null), WITH_VERDICTS],
      });

      await world.start();

      expect(world.requests[3]?.prompt).toContain("`previous`");
    });

    test("discards the verdicts of the findings that the cut of the previous result left out", async () => {
      const long = {
        ...PREVIOUS,
        report: {
          ...PREVIOUS.report,
          findings: Array.from({ length: 6 }, (_, index) => ({
            ...PREVIOUS.report.findings[0],
            line: index + 1,
            body: "b".repeat(2400),
          })),
        },
      };
      const world = setUp({
        ...CARRIED,
        rereview: { trigger: "relabel", replies: [], previous: long },
        outcomes: [
          READ,
          completed({
            ...ANSWER,
            previous: [
              { index: 5, verdict: "fixed" },
              { index: 6, verdict: "fixed" },
            ],
          }),
        ],
      });

      await world.start();

      expect(world.latest().reviewReport?.previous?.verdicts).toEqual([
        { index: 4, verdict: "fixed" },
      ]);
    });

    test("writes what the prompt showed into the record of the run when the prompt is built", async () => {
      const world = setUp({ ...CARRIED, outcomes: [READ, WITH_VERDICTS] });

      await world.start();

      expect(world.handed).toEqual([{ reviewId: "review-0", shown: 1 }]);
    });

    test("writes that nothing was shown for a first review", async () => {
      const world = setUp({
        snapshots: [{ ok: true, value: OTHER }],
        outcomes: [READ, WITH_VERDICTS],
      });

      await world.start();

      expect(world.handed).toEqual([null]);
    });

    // 頼みを作った後に、DB が、別の前のレビューと、別の件数を返すようになった場合。
    describe("when the answer of the store changes after the prompt was built", () => {
      const THREE = {
        ...PREVIOUS,
        reviewId: "review-9",
        report: {
          ...PREVIOUS.report,
          findings: Array.from({ length: 3 }, (_, index) => ({
            ...PREVIOUS.report.findings[0],
            line: index + 1,
          })),
        },
      };
      const DRIFTED = {
        ...CARRIED,
        rereviewAfterPrompt: {
          trigger: "relabel",
          replies: [],
          previous: THREE,
        },
        outcomes: [
          READ,
          completed({
            ...ANSWER,
            previous: [
              { index: 1, verdict: "fixed" },
              { index: 2, verdict: "fixed" },
            ],
          }),
        ],
      } as const;

      test("keeps the verdicts against the review that the prompt showed", async () => {
        const world = setUp({ ...DRIFTED });

        await world.start();

        expect(world.latest().reviewReport?.previous?.reviewId).toBe(
          "review-0",
        );
      });

      test("drops the verdicts beyond the count that the prompt showed", async () => {
        const world = setUp({ ...DRIFTED });

        await world.start();

        expect(world.latest().reviewReport?.previous?.verdicts).toEqual([
          { index: 0, verdict: "fixed" },
        ]);
      });

      test("does not ask for the verdicts when the prompt showed no previous result, even if the store now answers one", async () => {
        const world = setUp({
          ...DRIFTED,
          rereview: { trigger: "relabel", replies: [], previous: null },
          rereviewAfterPrompt: {
            trigger: "relabel",
            replies: [],
            previous: PREVIOUS,
          },
        });

        await world.start();

        expect(world.requests[1]?.prompt).not.toContain("`previous`");
      });
    });

    describe("after a pause", () => {
      const resumedRecord = (
        previous: HandedPrevious | null,
      ): PullRequestReviewRecord => ({
        id: "review-1",
        pullRequestId: "PR_1",
        runId: "run-1",
        headSha: HEAD,
        viewerLogin: "me",
        configSha: SHA,
        mode: "read_only",
        allowedMode: "read_only",
        trigger: "relabel",
        draftPolicy: "others",
        previous,
        reads: NO_READS,
        changes: null,
        diffRead: [],
        createdAt: NOW,
        ...NOT_EXECUTED,
      });

      test("asks for the same verdicts at the report, from the values that the record kept", async () => {
        const world = setUp({
          ...CARRIED,
          run: pausedAt("reporting", "session-1"),
          record: resumedRecord({ reviewId: "review-0", shown: 1 }),
          outcomes: [WITH_VERDICTS],
        });

        await world.start();

        expect(world.latest().reviewReport?.previous).toEqual({
          reviewId: "review-0",
          verdicts: [{ index: 0, verdict: "fixed" }],
        });
      });

      test("keeps the previous review that the record kept, even if the store now answers another", async () => {
        const world = setUp({
          ...CARRIED,
          run: pausedAt("reporting", "session-1"),
          record: resumedRecord({ reviewId: "review-5", shown: 2 }),
          outcomes: [WITH_VERDICTS],
        });

        await world.start();

        expect(world.latest().reviewReport?.previous).toEqual({
          reviewId: "review-5",
          verdicts: [
            { index: 0, verdict: "fixed" },
            { index: 1, verdict: "not_fixed" },
          ],
        });
      });

      test("keeps no verdicts for a record that kept no values, as a run from before the values were kept", async () => {
        const world = setUp({
          ...CARRIED,
          run: pausedAt("reporting", "session-1"),
          record: resumedRecord(null),
          outcomes: [WITH_VERDICTS],
        });

        await world.start();

        expect(world.latest().reviewReport?.previous).toBeNull();
      });

      test("does not ask for the verdicts for a record that kept no values", async () => {
        const world = setUp({
          ...CARRIED,
          run: pausedAt("reporting", "session-1"),
          record: resumedRecord(null),
          outcomes: [WITH_VERDICTS],
        });

        await world.start();

        expect(world.requests[0]?.prompt).not.toContain("`previous`");
      });

      test("continues the same session without writing the values again", async () => {
        const world = setUp({
          ...CARRIED,
          run: pausedAt("implementing", "session-1"),
          record: resumedRecord({ reviewId: "review-0", shown: 1 }),
          outcomes: [READ, WITH_VERDICTS],
        });

        await world.start();

        expect(world.handed).toEqual([]);
      });

      test("replaces the values together with the prompt when the prompt is built again without a session", async () => {
        const world = setUp({
          ...CARRIED,
          run: pausedAt("implementing", null),
          record: resumedRecord({ reviewId: "review-5", shown: 2 }),
          rereview: { trigger: "relabel", replies: [], previous: PREVIOUS },
          outcomes: [READ, WITH_VERDICTS],
        });

        await world.start();

        expect([
          world.handed,
          world.latest().reviewReport?.previous?.reviewId,
        ]).toEqual([[{ reviewId: "review-0", shown: 1 }], "review-0"]);
      });
    });
  });

  describe("after a fix of the findings", () => {
    // ラベルに同意したのは、古い先頭。PR の先頭(HEAD)は、修正の実行が push したコミット。
    const OLD = "d".repeat(40);
    const AFTER_LABEL = { ...LOCATION, headShaAtLabel: OLD };
    const FIX_FACTS = {
      findings: [{ reviewMode: "executing", reviewedHeadSha: OLD }],
      preparedHeadSha: OLD,
      pushedSha: HEAD,
    } as const;

    function afterFix(
      fix: RereviewContext["fix"],
      overrides: Partial<RereviewContext> = {},
    ): RereviewContext {
      return {
        trigger: "fix",
        replies: [],
        previous: PREVIOUS,
        fix,
        ...overrides,
      };
    }

    test("lets the code run at the commit that the fix run pushed", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("executing");
    });

    test("lets the code run after a conflict resolution moved the head on from the fix", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix({ ...FIX_FACTS, pushedSha: MOVED }),
        resolutions: [{ headSha: MOVED, pushedSha: HEAD }],
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("executing");
    });

    test("follows only the conflict resolutions, not every fix, from the consented head", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(null),
        revisionPushes: [
          {
            headSha: OLD,
            pushedSha: HEAD,
            entries: [{ kind: "screen", finding: null }],
          },
        ],
      });

      await world.start();

      expect([
        world.recorded[0]?.mode,
        world.events.filter((event) => event.endsWith(" acme/blog#31")),
      ]).toEqual(["read_only", ["resolutions acme/blog#31"]]);
    });

    test("records the trigger of the re-review after a fix", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
      });

      await world.start();

      expect(world.recorded[0]?.trigger).toBe("fix");
    });

    test("reads the files that changed between the previous head and the head", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
      });

      await world.start();

      expect(world.treeDiffs).toContainEqual([PREVIOUS.headSha, HEAD]);
    });

    test("gives the changed files to the prompt of the re-review", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
        changedSincePrevious: ["src/cache.ts", "src/cache.small.test.ts"],
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "src/cache.ts\nsrc/cache.small.test.ts\n</changed-files-",
      );
    });

    describe("narrowing the list of the changed files", () => {
      // 今の PR の変更の範囲は、src/cache.ts だけ。
      const RANGE = {
        mergeBase: MERGE_BASE,
        diff: [
          {
            status: "M",
            path: "src/cache.ts",
            oldMode: "100644",
            newMode: "100644",
            oldOid: null,
            newOid: null,
            added: 1,
            deleted: 1,
          },
        ],
      } as const;

      // 前のレビューの変更の範囲と、前の先頭から変わったファイルを決めて、最初の頼みを返す。
      async function promptOf(
        previousFiles: readonly string[] | null,
        changedSincePrevious: readonly string[],
        range: Options["range"] = RANGE,
      ) {
        const world = setUp({
          location: AFTER_LABEL,
          rereview: afterFix(FIX_FACTS, {
            previous: {
              ...PREVIOUS,
              changes:
                previousFiles === null
                  ? null
                  : { base: MERGE_BASE, files: previousFiles },
            },
          }),
          snapshots: [{ ok: true, value: { ...OWN, baseRefName: "trunk" } }],
          changedSincePrevious,
          ...(range === undefined ? {} : { range }),
        });
        await world.start();
        return world.requests[0]?.prompt;
      }

      test("leaves out the files that only came from the default branch", async () => {
        const prompt = await promptOf(
          ["src/cache.ts"],
          ["src/cache.ts", "src/unrelated.ts"],
        );

        expect(prompt).toMatch(/>\nsrc\/cache\.ts\n<\/changed-files-/);
      });

      test("keeps a file that the fix put back to the content of the default branch", async () => {
        const prompt = await promptOf(
          ["src/cache.ts", "src/reverted.ts"],
          ["src/cache.ts", "src/reverted.ts", "src/unrelated.ts"],
        );

        expect(prompt).toMatch(
          />\nsrc\/cache\.ts\nsrc\/reverted\.ts\n<\/changed-files-/,
        );
      });

      test("keeps a file that only the current range has", async () => {
        const prompt = await promptOf(
          ["src/other.ts"],
          ["src/cache.ts", "src/unrelated.ts"],
        );

        expect(prompt).toMatch(/>\nsrc\/cache\.ts\n<\/changed-files-/);
      });

      test("keeps every file when the range of the previous review is missing", async () => {
        const prompt = await promptOf(null, [
          "src/cache.ts",
          "src/unrelated.ts",
        ]);

        expect(prompt).toMatch(
          />\nsrc\/cache\.ts\nsrc\/unrelated\.ts\n<\/changed-files-/,
        );
      });

      test("keeps every file when the current range could not be read", async () => {
        const prompt = await promptOf(
          ["src/cache.ts"],
          ["src/cache.ts", "src/unrelated.ts"],
          { ...RANGE, diffFails: true },
        );

        expect(prompt).toMatch(
          />\nsrc\/cache\.ts\nsrc\/unrelated\.ts\n<\/changed-files-/,
        );
      });
    });

    test("asks for the changed files without the list when the previous commit is gone", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
        changedSincePreviousFails: true,
      });

      await world.start();

      expect(world.requests[0]?.prompt).not.toContain("<changed-files-");
    });

    test("logs that the changed files could not be read", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
        changedSincePreviousFails: true,
      });

      await world.start();

      expect(world.logged.map(([message]) => message)).toEqual([
        `Failed to read the files changed since the previous review of review run ${RUN.id}:`,
      ]);
    });

    test("does not log the changed files that could not be read when the run was stopped", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
        changedSincePreviousFails: true,
        stopsWhileReadingChangedFiles: true,
      });

      await world.start();

      expect(world.logged).toEqual([]);
    });

    test("does not read the changed files for a re-review that a reply started", async () => {
      const world = setUp({ rereview: reply([REPLY_BY_VIEWER]) });

      await world.start();

      expect(
        world.treeDiffs.filter(([from]) => from === PREVIOUS.headSha),
      ).toEqual([]);
    });

    test("tells the run of the code how to see the change of the fix", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect(world.requests[2]?.prompt).toContain(
        `git diff ${PREVIOUS.headSha}..HEAD`,
      );
    });

    test("tells the run of the code nothing of the fix when the previous review cannot be trusted", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS, {
          previous: { ...PREVIOUS, trusted: false },
        }),
        outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
      });

      await world.start();

      expect(world.requests[2]?.prompt).toBe(EXECUTE_PROMPT);
    });

    test("reads only when the head is not the commit that the fix run pushed", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix({ ...FIX_FACTS, pushedSha: MOVED }),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when the review that wrote the findings did not run the code", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix({
          ...FIX_FACTS,
          findings: [{ reviewMode: "read_only", reviewedHeadSha: OLD }],
        }),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when the fix run did not start at the head that was reviewed", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix({ ...FIX_FACTS, preparedHeadSha: MOVED }),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when the fix run cannot be found", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(null),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only when the facts of the fix run are not given", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(undefined),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("does not let the facts of a fix run extend the consent of a re-review by the label", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS, { trigger: "relabel" }),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only a pull request of another author even after a fix", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        snapshots: [{ ok: true, value: OTHER }],
        rereview: afterFix(FIX_FACTS),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    test("reads only a pull request from a fork even after a fix", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        snapshots: [{ ok: true, value: { ...OWN, isCrossRepository: true } }],
        rereview: afterFix(FIX_FACTS),
      });

      await world.start();

      expect(world.recorded[0]?.mode).toBe("read_only");
    });

    describe("the triage after a fix", () => {
      // 前のレビューは、修正の実行が始まった先頭(OLD)で、コードを動かして確かめた。
      const RAN = { ...PREVIOUS, headSha: OLD, ranCode: true };
      const DIFF_LINE = `${OLD} から今の先頭までの差分(修正が変えた所)だけを読んで判断してかまいません`;

      // 動かしてよいかを尋ねた頼みが、PR 全体で判断させるものか。
      function expectWholeTriage(prompt: string | undefined) {
        expect(prompt).toContain("動かして確かめてよいか");
        expect(prompt).not.toContain("差分(修正が変えた所)");
      }

      function triageAfterFix(options: Partial<Options> = {}) {
        return setUp({
          location: AFTER_LABEL,
          rereview: afterFix(FIX_FACTS, { previous: RAN }),
          previousIsAncestor: true,
          outcomes: [READ, completed(SAFE), completed(null), REPORT_ANSWER],
          ...options,
        });
      }

      test("lets the agent judge from the diff since the head the previous review ran", async () => {
        const world = triageAfterFix();

        await world.start();

        expect(world.requests[1]?.prompt).toContain(DIFF_LINE);
        expect(world.ancestry).toContainEqual([RUN.repository, OLD, HEAD]);
      });

      test("asks to judge from the whole pull request when the previous review did not run the code", async () => {
        const world = triageAfterFix({
          rereview: afterFix(FIX_FACTS, {
            previous: { ...RAN, ranCode: false },
          }),
        });

        await world.start();

        expectWholeTriage(world.requests[1]?.prompt);
        expect(world.ancestry).toEqual([]);
      });

      test("asks to judge from the whole pull request when the previous review is not passed to the rereview", async () => {
        const world = triageAfterFix({
          rereview: afterFix(FIX_FACTS, {
            previous: { ...RAN, trusted: false },
          }),
        });

        await world.start();

        expect(world.requests[0]?.prompt).toContain(
          "PR を最初から確かめてください",
        );
        expectWholeTriage(world.requests[1]?.prompt);
        expect(world.ancestry).toEqual([]);
      });

      test("asks to judge from the whole pull request when the previous head is not in the history of the head", async () => {
        const world = triageAfterFix({ previousIsAncestor: false });

        await world.start();

        expectWholeTriage(world.requests[1]?.prompt);
      });

      test("asks to judge from the whole pull request when the history cannot be read", async () => {
        const world = triageAfterFix({ previousIsAncestor: "fails" });

        await world.start();

        expectWholeTriage(world.requests[1]?.prompt);
        expect(world.logged.map(([message]) => message)).toContain(
          `Failed to read whether the previous head is in the history of the head of review run ${RUN.id}:`,
        );
      });

      test("asks to judge from the whole pull request when the fix run did not start at the previous head", async () => {
        // 前のレビューの後に、ほかのコミットが入り、修正の実行は、その先頭から始まった。
        const world = triageAfterFix({
          rereview: afterFix(FIX_FACTS, {
            previous: { ...RAN, headSha: MOVED },
          }),
        });

        await world.start();

        expectWholeTriage(world.requests[1]?.prompt);
        expect(world.ancestry).toEqual([]);
      });

      test("asks to judge from the whole pull request when the head is not the commit the fix run pushed", async () => {
        // 人が、今の先頭でラベルを付け直した。修正の実行のコミットでない先頭も、動かす方式になる。
        const world = triageAfterFix({
          location: { ...LOCATION, headShaAtLabel: HEAD },
          rereview: afterFix(
            { ...FIX_FACTS, pushedSha: MOVED },
            { previous: RAN },
          ),
        });

        await world.start();

        expect(world.recorded[0]?.mode).toBe("executing");
        expectWholeTriage(world.requests[1]?.prompt);
      });

      test("asks to judge from the whole pull request for a re-review that a reply started", async () => {
        const world = triageAfterFix({
          location: { ...LOCATION, headShaAtLabel: HEAD },
          rereview: {
            trigger: "reply",
            replies: [REPLY_BY_VIEWER],
            previous: RAN,
          },
        });

        await world.start();

        expect(world.recorded[0]?.mode).toBe("executing");
        expectWholeTriage(world.requests[1]?.prompt);
      });

      test("does not run the code when the agent judges from the diff that it should not", async () => {
        const world = triageAfterFix({
          outcomes: [READ, completed(UNSAFE), REPORT_ANSWER],
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(DIFF_LINE);
        expect(world.settled).toEqual([
          { executed: false, stopReason: UNSAFE.reason },
        ]);
        expect(world.commands).toEqual([]);
      });
    });

    test("tells the agent that the findings were fixed", async () => {
      const world = setUp({
        location: AFTER_LABEL,
        rereview: afterFix(FIX_FACTS),
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "指摘を直す修正を PR に push しました",
      );
    });
  });
});
