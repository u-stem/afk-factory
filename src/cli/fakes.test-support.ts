/**
 * CLI のテストが使う、偽のサーバーと入出力と、応答の見本。
 *
 * 本番のコードからは import しない。見本の型は、サーバーの応答の型から取るので、応答の形が変わると、ここが型検査で落ちる。
 */

import { afterEach } from "bun:test";

import {
  createClient,
  type Product,
  type Run,
  type Transport,
  type WorkItemDetail,
} from "@/cli/client";
import type { Context, Io } from "@/cli/context";
import { createScreen } from "@/cli/lib/step";
import { createStyle } from "@/cli/lib/style";
import { runCli } from "@/cli/run";
import { fakeHost } from "@/cli/service/service.test-support";
import type {
  AuditProposals,
  Factory,
  LeftoverIssue,
  Metrics,
  MetricsSeries,
  RepeatedFailures,
  SettingChanges,
  WorkItemStatus,
  WorkItemSummary,
} from "@/shared/api-types";
import { COUNT_LIMIT_DEFAULTS } from "@/shared/count-limits.test-support";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";
import { LIMIT_DEFAULTS } from "@/shared/stage-limits.test-support";

/** 偽のサーバーが受けた要求。 */
type RecordedCall = {
  readonly method: string;
  /** パスと問い合わせ。例: `/api/work-items/done?limit=50`。 */
  readonly path: string;
  /** 本文を JSON として読んだ値。本文がなければ undefined。 */
  readonly body: unknown;
};

/** 経路の答え。`Response` を返す関数でも、`Response` でもよい。 */
export type Route = Response | ((call: RecordedCall) => Response);

/**
 * 経路ごとに決まった答えを返す、偽のサーバーを作る。
 *
 * 経路は `"GET /api/work-items"` のように、メソッドとパス(問い合わせを含む)で書く。
 * 決めていない経路には、テストが気づけるよう、500 を返す。
 *
 * @param routes 経路と答え。
 * @returns 要求の送り先と、受けた要求の記録。
 */
export function fakeServer(routes: Readonly<Record<string, Route>>) {
  const calls: RecordedCall[] = [];
  const transport: Transport = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const call: RecordedCall = {
      method: request.method,
      path: `${url.pathname}${url.search}`,
      body: text === "" ? undefined : JSON.parse(text),
    };
    calls.push(call);
    const route = routes[`${call.method} ${call.path}`];
    if (route === undefined) {
      return Response.json(
        { error: "no route in the fake server" },
        { status: 500 },
      );
    }
    return typeof route === "function" ? route(call) : route.clone();
  };
  return { transport, calls };
}

/**
 * 送り先の URL を文字列にする。
 *
 * @param input 偽の送り先に渡された、要求の送り先。
 */
export function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/** 本文のない成功(204)。 */
export function noContent(): Response {
  return new Response(null, { status: 204 });
}

/** 状態コードと JSON の本文の答え。 */
export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

/**
 * 開始日時を知らない古いサーバーの応答を作る。古いサーバーは、`startAfter` を null にせず、欄そのものを返さない。
 *
 * @param body 今のサーバーの応答の見本。
 * @returns どの深さからも `startAfter` の欄を除いた応答。
 */
export function jsonWithoutStartAfter(body: unknown): Response {
  return new Response(
    JSON.stringify(body, (key, value: unknown) =>
      key === "startAfter" ? undefined : value,
    ),
    { headers: { "content-type": "application/json" } },
  );
}

/**
 * 「録画を残す」を知らない古いサーバーの応答を作る。古いサーバーは、`recording` の欄そのものを返さない。
 *
 * @param body 今のサーバーの応答の見本。
 * @returns どの深さからも `recording` の欄を除いた応答。
 */
export function jsonWithoutRecording(body: unknown): Response {
  return new Response(
    JSON.stringify(body, (key, value: unknown) =>
      key === "recording" ? undefined : value,
    ),
    { headers: { "content-type": "application/json" } },
  );
}

/** 決まった時刻。テストの出力に出る日時が、変わらないようにする。 */
export const NOW = new Date("2026-12-07T03:30:00Z");

/** テストが使う時間帯。 */
export const TIME_ZONE = "Asia/Tokyo";

/**
 * 出力を集める、偽の入出力を作る。
 *
 * @param overrides 変えたい項目。
 * @returns 入出力と、書かれた文字列を読む関数。
 */
export function fakeIo(overrides: Partial<Io> = {}) {
  let out = "";
  let err = "";
  const io: Io = {
    env: {},
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    outIsTty: false,
    errIsTty: false,
    inIsTty: false,
    columns: undefined,
    readStdin: async () => ({ kind: "ok", text: "" }),
    readLine: async () => undefined,
    readFile: async () => ({ kind: "unreadable" }),
    edit: async () => ({ kind: "ok", text: "" }),
    keepText: async () => undefined,
    version: async () => ({
      version: "1.2.3",
      tag: undefined,
      commit: "abc1234",
    }),
    openUrl: async () => ({ kind: "ok" }),
    service: fakeHost().host,
    transport: async () => Response.json({}, { status: 500 }),
    now: () => NOW,
    timeZone: TIME_ZONE,
    clock: { now: () => 0, every: () => () => {} },
    sleep: async () => {},
    guard: () => () => {},
    ...overrides,
  };
  return { io, stdout: () => out, stderr: () => err };
}

/**
 * 送れなかった説明を残す、偽の口を作る。
 *
 * @param path 残したことにするファイルのパス。undefined なら、残せなかったことにする。
 * @returns 口と、渡された文の記録。
 */
export function fakeKeeper(path: string | undefined) {
  const kept: string[] = [];
  return {
    kept,
    keepText: async (text: string) => {
      kept.push(text);
      return path;
    },
  };
}

/** 偽のサーバーの接続先。 */
const BASE_URL = "http://127.0.0.1:23500";

/**
 * コマンドの本体に渡す文脈を、偽の入出力で作る。
 *
 * @param routes 偽のサーバーの経路と答え。
 * @param overrides 変えたい文脈の項目。
 * @returns 文脈と、書かれた文字列を読む関数。
 */
export function fakeContext(
  routes: Readonly<Record<string, Route>> = {},
  overrides: Partial<Context> = {},
) {
  const { io, stdout, stderr } = fakeIo();
  const server = fakeServer(routes);
  // 既定は、標準出力が端末でない形(今までの文をそのまま出す)。
  const screen =
    overrides.screen ??
    createScreen({
      mode: "plain",
      out: io.out,
      err: io.err,
      width: () => undefined,
      clock: io.clock,
      guard: io.guard,
      style: createStyle(false),
      errStyle: createStyle(false),
    });
  const context: Context = {
    io: {
      out: screen.out,
      err: screen.err,
      inIsTty: io.inIsTty,
      outIsTty: io.outIsTty,
      readStdin: io.readStdin,
      readLine: io.readLine,
      readFile: io.readFile,
      edit: io.edit,
      keepText: io.keepText,
      openUrl: io.openUrl,
      version: io.version,
      service: io.service,
      clock: io.clock,
      sleep: io.sleep,
    },
    screen,
    api: createClient(BASE_URL, server.transport),
    baseUrl: BASE_URL,
    mayCallServer: true,
    style: createStyle(false),
    errStyle: createStyle(false),
    width: undefined,
    json: false,
    now: NOW,
    timeZone: TIME_ZONE,
    ...overrides,
  };
  return { context, stdout, stderr, calls: server.calls };
}

let sequence = 0;
afterEach(() => {
  sequence = 0;
});

// 状態だけで決まる、人の番の種類。
const TURN_OF_STATUS: Partial<
  Record<WorkItemStatus, NonNullable<WorkItemSummary["turn"]>>
> = {
  failed: "failure",
  awaiting_input: "question",
  in_review: "pull_request",
  reported: "report",
};

// 見本のタスクが人の番か。サーバーの決め(`humanTurnOf`)のうち、見本が使う分だけである。一時停止は、番でないとする。
function turnOf(item: Partial<WorkItemSummary>): WorkItemSummary["turn"] {
  if (item.postMergeProblem != null) return "post_merge";
  if (item.factoryWait != null || item.findingFixWait != null) return null;
  return TURN_OF_STATUS[item.status ?? "todo"] ?? null;
}

/** タスクの一覧の1件が持つ、実行の要約の見本。 */
export function runSummary(
  overrides: Partial<NonNullable<WorkItemSummary["run"]>> = {},
): NonNullable<WorkItemSummary["run"]> {
  return {
    phase: "implementing",
    fixCount: 0,
    result: "running",
    failureKind: null,
    limitStop: null,
    startedAt: "2026-12-07T03:00:00.000Z",
    prNumber: null,
    prUrl: null,
    pauseReason: null,
    resumeRequested: false,
    activeMs: 8 * 60_000,
    pausedMs: 0,
    resumesAt: null,
    stopResume: "none",
    originRunId: null,
    ...overrides,
  };
}

/** タスクの一覧の1件の見本。人の番かは、渡した値から決める。 */
export function summary(
  overrides: Partial<WorkItemSummary> = {},
): WorkItemSummary {
  sequence += 1;
  return {
    id: `0192ce07-0000-7000-8000-${String(sequence).padStart(12, "0")}`,
    number: sequence,
    kind: "feature",
    title: `タスク ${sequence}`,
    source: "ui",
    status: "todo",
    productId: null,
    createdAt: "2026-12-04T00:05:00.000Z",
    finishedAt: null,
    run: null,
    repository: null,
    startBlocker: null,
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
    stopKind: null,
    findingFixWait: null,
    continuationWait: null,
    findingFixOrigin: null,
    blockedBy: [],
    factoryWait: null,
    cautioned: false,
    turn: turnOf(overrides),
    parent: null,
    origin: null,
    ...overrides,
  };
}

/** 並んでいる依頼の、サーバーの答えの欄の見本。どの決まりにも当たらず、頼み直しても枠を待つだけである。 */
export const REQUEST_ANSWERS: Pick<
  NonNullable<WorkItemDetail["changeRequest"]>,
  "outlook" | "askedWait"
> = {
  outlook: {
    neverStarts: false,
    mayBecomeFindings: false,
    keepsFindingsWaiting: false,
    reviewMayFollow: true,
  },
  askedWait: null,
};

/** タスク1件の見本。 */
export function detail(
  overrides: Partial<WorkItemDetail> = {},
): WorkItemDetail {
  return {
    id: "0192ce07-0000-7000-8000-000000000001",
    number: 1,
    kind: "feature",
    title: "タスク 1",
    description: "",
    source: "ui",
    status: "todo",
    finishedAt: null,
    productId: null,
    repository: null,
    startBlocker: null,
    startAfter: null,
    recording: false,
    docker: false,
    configIssues: null,
    extensionIssues: null,
    canceledMidRun: false,
    patternJudgementPending: false,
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
    createdAt: "2026-12-04T00:05:00.000Z",
    updatedAt: "2026-12-04T00:35:00.000Z",
    ...overrides,
  };
}

/** 入力待ちの止まりの事実の見本。 */
export const INPUT_FACTS: NonNullable<
  NonNullable<WorkItemDetail["inputRequest"]>["facts"]
> = {
  failedCheck: "lint",
  fixCount: 2,
  fixLimit: 2,
  activeMs: 12 * 60_000,
  costUsd: 0.756,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
  headSha: "a".repeat(40),
  changes: {
    files: 3,
    additions: 120,
    deletions: 14,
    paths: ["src/a.ts", "src/b.ts"],
    omitted: 1,
  },
  uncommitted: { paths: [], omitted: 0 },
  reviewFlags: [],
};

/** 開いた入力待ちの止まりの見本。 */
export function inputRequest(
  overrides: Partial<NonNullable<WorkItemDetail["inputRequest"]>> = {},
): NonNullable<WorkItemDetail["inputRequest"]> {
  return {
    id: "0192ce07-2222-7000-8000-000000000001",
    state: "unanswered",
    failureKind: "checks_failed",
    facts: INPUT_FACTS,
    factsUnreadable: false,
    brief: null,
    agentMessage: "どちらの形にしますか。",
    agentMessageTruncated: false,
    askedAt: "2026-12-04T00:40:00.000Z",
    note: null,
    answeredAt: null,
    answeredEntry: null,
    completable: false,
    stopKind: null,
    ...overrides,
  };
}

/** 実行が書いた要件の見本。 */
export const REQUIREMENTS_SAMPLE: NonNullable<Run["requirements"]> = {
  summary: "Readers can search the posts by title",
  acceptanceCriteria: ["Typing in the box narrows the list"],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
  digest: "f".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T00:20:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
};

/** 実行が書いた設計の見本。 */
export const DESIGN_SAMPLE: NonNullable<Run["design"]> = {
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: [],
  overview: null,
  answers: [],
  mockup: null,
  mockupVersion: 0,
  mockupRedoable: false,
  details: null,
  decision: null,
  digest: "d".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T00:20:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
  split: null,
  refutation: null,
};

/** 実行1回の見本。 */
export function run(overrides: Partial<Run> = {}): Run {
  return {
    id: "0192ce07-1111-7000-8000-000000000001",
    attempt: 1,
    repository: "acme/web",
    branch: "afk/1",
    startSha: "a".repeat(40),
    phase: "implementing",
    pattern: null,
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    limitStop: null,
    failureDetail: null,
    failedCheck: null,
    startedAt: "2026-12-04T00:10:00.000Z",
    finishedAt: "2026-12-04T00:40:00.000Z",
    activeMs: 30 * 60_000,
    costUsd: 1.234,
    sessionId: null,
    prNumber: null,
    prUrl: null,
    pauseReason: null,
    resumeRequested: false,
    pausedMs: 0,
    resumesAt: null,
    stopResume: "none",
    extensions: null,
    closeReason: null,
    closeEntry: null,
    pushAllowedEntry: null,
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
    recording: null,
    screenshots: null,
    originRunId: null,
    report: null,
    reportUnreadable: false,
    reviewReport: null,
    reviewReportUnreadable: false,
    reviewPost: null,
    reviewPostState: null,
    changeSummary: null,
    autoReview: null,
    handoff: null,
    findingFixes: [],
    fixRereview: null,
    requirements: null,
    design: null,
    prePrReviews: [],
    placeKind: null,
    claudeCodeVersions: [],
    models: [],
    modelMismatch: false,
    efforts: [],
    costBreakdown: null,
    changeRequest: null,
    ...overrides,
  };
}

/** プロダクトの見本。 */
export function product(overrides: Partial<Product> = {}): Product {
  return {
    id: "0192ce07-2222-7000-8000-000000000001",
    name: "ストア",
    repositories: ["acme/store-web"],
    ...overrides,
  };
}

/** ファクトリーの状態の見本。 */
export function factory(overrides: Partial<Factory> = {}): Factory {
  return {
    settings: {
      autoRun: false,
      keepAwake: true,
      issueIntake: false,
      pullRequestReview: false,
      pullRequestReviewPosting: false,
      reviewDraft: "others",
      reviewFindingFix: true,
      prePrReview: false,
      mergedAudit: false,
      mcpDocumentApproval: true,
      mcpResultAnswers: true,
      mcpWorkRequests: true,
      mcpGithubWrites: true,
      mcpWorkflowApproval: false,
      autoUpdate: false,
      autoUpdateIntervalHours: 3,
      timeLimitMinutes: 60,
      budgetUsd: 5,
      usageThresholdPercent: 80,
      weeklyUsageThresholdPercent: 90,
      reviewBacklogLimit: 3,
      parallelRuns: 1,
      parallelWrites: 1,
      parallelDockerRuns: 1,
      canceledWorkDays: 30,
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
    issueLabelSuffix: "-agent",
    defaultCommitSignature:
      "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
    limitDefaults: LIMIT_DEFAULTS,
    countLimitDefaults: COUNT_LIMIT_DEFAULTS,
    codexLogin: null,
    login: {
      loggedIn: true,
      expiresAt: "2026-12-27T00:00:00.000Z",
      command: "claude auth login",
    },
    usage: null,
    usageBlockingWindow: null,
    running: false,
    inFlight: false,
    hold: null,
    idleReason: null,
    inReviewCount: 0,
    pausedCount: 0,
    awaitingInputCount: 0,
    gateReviewCount: 0,
    inputQueuedCount: 0,
    configsUnread: false,
    usageLimitEndsAt: null,
    fixLimit: 2,
    blocked: [],
    attention: [],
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
    version: {
      commit: "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2",
      tag: "v0.2.0",
    },
    ...overrides,
  };
}

type PullRequestGroup =
  Metrics["byChange"]["pullRequests"]["bySize"]["under_50"];
type ReviewGroup = Metrics["byChange"]["reviews"]["bySize"]["under_50"];

// PR の区分の見本。PR のない区分になる。
function pullRequestGroup(
  overrides: Partial<PullRequestGroup> = {},
): PullRequestGroup {
  return {
    pullRequestCount: 0,
    mergedCount: 0,
    mergedUntouched: { numerator: 0, denominator: 0 },
    laterDefects: { numerator: 0, denominator: 0 },
    humanChangeRequestTotal: 0,
    ...overrides,
  };
}

// レビューの区分の見本。レビューのない区分になる。
function reviewGroup(overrides: Partial<ReviewGroup> = {}): ReviewGroup {
  return {
    count: 0,
    costUsdPerReview: null,
    findingTotal: 0,
    findingReviewCount: 0,
    withMust: { numerator: 0, denominator: 0 },
    ...overrides,
  };
}

/** 変更の要約の区分の見本。`metrics()` の4つの PR と5つのレビューを、区分に分けたもの。 */
function changeBreakdown(): Metrics["byChange"] {
  const small = pullRequestGroup({
    pullRequestCount: 1,
    mergedCount: 1,
    mergedUntouched: { numerator: 1, denominator: 1 },
    laterDefects: { numerator: 0, denominator: 1 },
  });
  const middle = pullRequestGroup({
    pullRequestCount: 1,
    mergedCount: 1,
    mergedUntouched: { numerator: 0, denominator: 1 },
    laterDefects: { numerator: 1, denominator: 1 },
    humanChangeRequestTotal: 1,
  });
  const closed = pullRequestGroup({
    pullRequestCount: 1,
    mergedUntouched: { numerator: 0, denominator: 1 },
  });
  const unrecorded = pullRequestGroup({
    pullRequestCount: 1,
    mergedCount: 1,
    laterDefects: { numerator: 0, denominator: 1 },
  });
  const none = pullRequestGroup();
  return {
    pullRequests: {
      bySize: {
        under_50: small,
        "50_to_199": middle,
        "200_to_499": closed,
        "500_or_more": none,
        unrecorded,
      },
      byFlag: {
        flagged: pullRequestGroup({
          ...middle,
          humanChangeRequestTotal: 1,
        }),
        unflagged: small,
        unrecorded: unrecorded,
      },
      byFlagKind: {
        agent_instructions: none,
        claude_settings: none,
        mcp_config: none,
        implicit_commands: none,
        factory_config: none,
        test_deleted: none,
        test_skipped: none,
        test_unread: none,
        hidden_characters: none,
        contents_unread: none,
        tooling_config: none,
        dependencies: middle,
        deploy_config: none,
        infra_config: none,
        migrations: middle,
        protected_paths: none,
        ci_files: none,
        closing_reference: none,
        unread_commits: none,
      },
    },
    reviews: {
      bySize: {
        under_50: reviewGroup({
          count: 2,
          costUsdPerReview: 0.75,
          findingTotal: 3,
          findingReviewCount: 2,
          withMust: { numerator: 0, denominator: 2 },
        }),
        "50_to_199": reviewGroup({
          count: 1,
          costUsdPerReview: 1.5,
          findingTotal: 4,
          findingReviewCount: 1,
          withMust: { numerator: 1, denominator: 1 },
        }),
        "200_to_499": reviewGroup(),
        "500_or_more": reviewGroup({
          count: 1,
          costUsdPerReview: 3.25,
          findingTotal: 6,
          findingReviewCount: 1,
          withMust: { numerator: 0, denominator: 1 },
        }),
        unrecorded: reviewGroup({
          count: 1,
          costUsdPerReview: 1.5,
          findingReviewCount: 0,
        }),
      },
    },
  };
}

/** PR もレビューもない期間の、変更の要約の区分の見本。どの区分も、何も数えない。 */
export function emptyChangeBreakdown(): Metrics["byChange"] {
  const none = pullRequestGroup();
  const noReviews = reviewGroup();
  return {
    pullRequests: {
      bySize: {
        under_50: none,
        "50_to_199": none,
        "200_to_499": none,
        "500_or_more": none,
        unrecorded: none,
      },
      byFlag: { flagged: none, unflagged: none, unrecorded: none },
      byFlagKind: {
        agent_instructions: none,
        claude_settings: none,
        mcp_config: none,
        implicit_commands: none,
        factory_config: none,
        test_deleted: none,
        test_skipped: none,
        test_unread: none,
        hidden_characters: none,
        contents_unread: none,
        tooling_config: none,
        dependencies: none,
        deploy_config: none,
        infra_config: none,
        migrations: none,
        protected_paths: none,
        ci_files: none,
        closing_reference: none,
        unread_commits: none,
      },
    },
    reviews: {
      bySize: {
        under_50: noReviews,
        "50_to_199": noReviews,
        "200_to_499": noReviews,
        "500_or_more": noReviews,
        unrecorded: noReviews,
      },
    },
  };
}

// 観点ごとの数字の見本。観点を記録する前のレビューと監査も含む。
function byAspect(): Metrics["byAspect"] {
  return {
    prePrReviews: {
      acceptance: { reviews: 4, findings: 3, must: 1 },
      impact: { reviews: 4, findings: 2, must: 1 },
      design: { reviews: 0, findings: 0, must: 0 },
      ui: { reviews: 1, findings: 1, must: 0 },
      security: { reviews: 0, findings: 0, must: 0 },
      migration: { reviews: 0, findings: 0, must: 0 },
      interface: { reviews: 0, findings: 0, must: 0 },
      operation: { reviews: 0, findings: 0, must: 0 },
      unrecorded: { reviews: 2, findings: 5, must: 2 },
    },
    dropped: {
      count: 3,
      findings: {
        acceptance: 0,
        impact: 1,
        design: 0,
        ui: 2,
        security: 0,
        migration: 0,
        interface: 0,
        operation: 0,
        unrecorded: 0,
      },
    },
    reviews: {
      acceptance: { reviews: 3, findings: 2, must: 0 },
      impact: { reviews: 3, findings: 1, must: 1 },
      design: { reviews: 0, findings: 0, must: 0 },
      ui: { reviews: 0, findings: 0, must: 0 },
      security: { reviews: 0, findings: 0, must: 0 },
      migration: { reviews: 0, findings: 0, must: 0 },
      interface: { reviews: 0, findings: 0, must: 0 },
      operation: { reviews: 0, findings: 0, must: 0 },
      unrecorded: { reviews: 1, findings: 10, must: 0 },
    },
    audits: {
      count: 9,
      findings: {
        acceptance: 1,
        impact: 3,
        design: 0,
        ui: 0,
        security: 0,
        migration: 0,
        interface: 0,
        operation: 0,
        none: 2,
        unrecorded: 7,
      },
      coverage: {
        acceptance: coverage({ asked: [9, 1, 1] }),
        impact: coverage({ asked: [8, 2, 1], unknown: [1, 1] }),
        design: coverage({ asked: [9, 0, 0] }),
        ui: coverage({ asked: [5, 0, 0], notAsked: [4, 0] }),
        security: coverage({ asked: [9, 0, 0] }),
        migration: coverage({ asked: [9, 0, 0] }),
        interface: coverage({ asked: [9, 0, 0] }),
        operation: coverage({ unknown: [9, 0] }),
      },
    },
  };
}

// 観点1つの、監査の指摘の分け方。`[PR の数, 指摘の数]` で渡し、`asked` は、見落としの数を続ける。省いた区分は0件である。
function coverage({
  asked = [0, 0, 0],
  notAsked = [0, 0],
  unknown = [0, 0],
}: {
  readonly asked?: readonly [number, number, number];
  readonly notAsked?: readonly [number, number];
  readonly unknown?: readonly [number, number];
}): Metrics["byAspect"]["audits"]["coverage"]["ui"] {
  return {
    asked: { pullRequests: asked[0], findings: asked[1], missed: asked[2] },
    notAsked: { pullRequests: notAsked[0], findings: notAsked[1] },
    unknown: { pullRequests: unknown[0], findings: unknown[1] },
  };
}

// 差し戻しの見本。戻り方と理由の区分は、どれも1件以上か、0件のものを混ぜる。
function sendBacks(): Metrics["sendBacks"] {
  return {
    gateRedos: {
      requirements_gate_to_requirements: { count: 2, gateArrivals: 5 },
      design_gate_to_design: { count: 1, gateArrivals: 3 },
      design_gate_to_requirements: { count: 0, gateArrivals: 3 },
    },
    changeRequests: {
      count: 3,
      byKind: {
        screen: 2,
        conflict: 0,
        auto_conflict: 1,
        auto_ci: 0,
        review_comment: 1,
        review: 0,
        issue_comment: 0,
        review_finding: 0,
        delegated: 0,
        delegated_conflict: 0,
      },
      pullRequests: 4,
    },
    pullRequestRedos: {
      count: 1,
      byCloseReason: {
        intent: 0,
        approach: 1,
        defect: 0,
        too_big: 0,
        other: 0,
        unset: 0,
      },
      pullRequests: 4,
    },
  };
}

// モデルごとの呼び出しの見本。名前のない行と、費用のない行と、失敗のある行と、effort の記録がない行を持つ。
function modelCalls(): Metrics["modelCalls"] {
  return {
    launches: 5,
    launchesWithRecords: 4,
    models: [
      { model: "claude-opus-4-8", requests: 12, failures: 1, costUsd: 3.5 },
      { model: "claude-haiku-4-5", requests: 30, failures: 0, costUsd: null },
      { model: null, requests: 2, failures: 0, costUsd: 0 },
    ],
    others: null,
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
      others: null,
    },
  };
}

/** PR 前のレビューの数字の見本。`metrics()` の4つの PR を、レビューの結果に分けたもの。 */
function prePrReviews(): Metrics["prePrReviews"] {
  return {
    outcomeCounts: { reviewed: 5, failed: 2, skipped: 1 },
    failureReasonCounts: {
      diff_unreadable: 0,
      budget_cap: 1,
      time_cap: 0,
      run_budget: 0,
      run_time: 0,
      run_limit: 0,
      extension_mismatch: 0,
      agent_error: 0,
      no_report: 1,
      unreadable_record: 0,
    },
    skipReasonCounts: { empty_diff: 1, budget_short: 0, time_short: 0 },
    costUsdPerReview: 0.75,
    findingCounts: { must: 2, nits: 4, imo: 3, q: 1 },
    mustDepthCounts: { reproduced: 0, traced: 1, guessed: 1, unrecorded: 0 },
    findingTotal: 10,
    withoutFindings: { numerator: 1, denominator: 4 },
    withMust: { numerator: 2, denominator: 4 },
    byResult: {
      with_must: pullRequestGroup({
        pullRequestCount: 1,
        mergedCount: 1,
        mergedUntouched: { numerator: 0, denominator: 1 },
        laterDefects: { numerator: 1, denominator: 1 },
        humanChangeRequestTotal: 1,
      }),
      without_must: pullRequestGroup({
        pullRequestCount: 2,
        mergedCount: 2,
        mergedUntouched: { numerator: 2, denominator: 2 },
        laterDefects: { numerator: 0, denominator: 2 },
      }),
      not_reviewed: pullRequestGroup({
        pullRequestCount: 1,
        mergedUntouched: { numerator: 0, denominator: 1 },
      }),
    },
    agreement: {
      pairCount: 3,
      bothMust: 1,
      preOnlyMust: 0,
      postOnlyMust: 1,
      neitherMust: 1,
    },
  };
}

/** 期間の数字の見本。 */
export function metrics(overrides: Partial<Metrics> = {}): Metrics {
  return {
    pullRequestCount: 4,
    mergedCount: 3,
    closedCount: 1,
    closeReasonCounts: {
      intent: 0,
      approach: 1,
      defect: 0,
      too_big: 0,
      other: 0,
      unset: 0,
    },
    mergedUntouched: { numerator: 1, denominator: 3 },
    mergedWithoutHumanCommits: { numerator: 2, denominator: 3 },
    postMergeCiFailures: { numerator: 0, denominator: 2 },
    laterDefects: { numerator: 1, denominator: 3 },
    humanCommitTotal: 1,
    humanChangeRequestTotal: 1,
    findingRevisionTotal: 0,
    humanInputTotal: 2,
    uncountedMergeCount: 1,
    averageFixCount: 0.5,
    stoppedRuns: { numerator: 1, denominator: 6 },
    retryCount: 1,
    medianMsToPullRequest: 42 * 60_000,
    medianMsInReview: 90 * 60_000,
    costUsdPerMerge: 2.314,
    activeMsPerMerge: 18 * 60_000,
    spending: {
      totalUsd: 21.5,
      byWork: { implementation: 12, review: 7.5, investigation: 0, audit: 2 },
    },
    reviews: {
      count: 5,
      executedCount: 2,
      readOnlyCount: 3,
      costUsdPerReview: 1.5,
      costUsdPerExecutedReview: 2.25,
      costUsdPerReadOnlyReview: 0.9,
      activeMsPerReview: 6 * 60_000,
      findingCounts: { must: 1, nits: 6, imo: 4, q: 2 },
      mustDepthCounts: { reproduced: 0, traced: 1, guessed: 0, unrecorded: 0 },
      findingTotal: 13,
      withoutFindings: { numerator: 1, denominator: 4 },
      withMust: { numerator: 1, denominator: 4 },
      findingOutcomes: {
        handedOffCount: 8,
        counts: {
          fixed: 3,
          declined: 2,
          answered: 1,
          failed: 1,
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
            fixed: 2,
            declined: 1,
            answered: 0,
            failed: 1,
            fixing: 0,
            undetermined: 0,
          },
          nits: {
            fixed: 0,
            declined: 1,
            answered: 1,
            failed: 0,
            fixing: 0,
            undetermined: 0,
          },
          q: {
            fixed: 0,
            declined: 0,
            answered: 0,
            failed: 0,
            fixing: 1,
            undetermined: 0,
          },
        },
      },
    },
    byChange: changeBreakdown(),
    prePrReviews: prePrReviews(),
    modelCalls: modelCalls(),
    sendBacks: sendBacks(),
    byAspect: byAspect(),
    internalErrors: {
      count: 0,
      recording: "full",
      since: "2026-11-01T00:00:00.000Z",
    },
    unexpectedStops: {
      count: 0,
      recording: "full",
      since: "2026-11-01T00:00:00.000Z",
    },
    stopReasons: {
      counts: stopReasonCounts({ checks_failed: 1 }),
      awaitedInputCount: 0,
      items: [],
    },
    internalErrorGroups: { rows: [], others: null },
    ...overrides,
  };
}

// 区切りごとの数字は、期間だけの欄(サーバーの `PeriodOnlyMetric`)を持たない。
function seriesMetrics(
  overrides: Partial<Metrics> = {},
): MetricsSeries["buckets"][number]["metrics"] {
  const {
    byChange: _byChange,
    prePrReviews: _prePrReviews,
    modelCalls: _modelCalls,
    sendBacks: _sendBacks,
    byAspect: _byAspect,
    stopReasons: _stopReasons,
    internalErrorGroups: _internalErrorGroups,
    ...series
  } = metrics(overrides);
  return series;
}

/** 区切った期間の数字の見本。1つ目の区切りは `metrics()` と同じ数字で、2つ目は PR のない区切り。区分は持たない。 */
export function metricsSeries(by: MetricsSeries["by"] = "week"): MetricsSeries {
  return {
    by,
    buckets: [
      { since: "2026-12-01", until: "2026-12-07", metrics: seriesMetrics() },
      {
        since: "2026-12-08",
        until: "2026-12-10",
        metrics: seriesMetrics({
          pullRequestCount: 0,
          mergedCount: 0,
          closedCount: 0,
          mergedUntouched: { numerator: 0, denominator: 0 },
          stoppedRuns: { numerator: 0, denominator: 0 },
          costUsdPerMerge: null,
        }),
      },
    ],
  };
}

/**
 * 偽のサーバーと偽の入出力で、CLI を1回動かす。
 *
 * @param argv CLI より後の引数。
 * @param routes 偽のサーバーの経路と答え。
 * @param overrides 変えたい入出力の項目。
 * @returns 終了コード、標準出力、標準エラー、偽のサーバーが受けた要求。
 */
export async function cli(
  argv: readonly string[],
  routes: Readonly<Record<string, Route>> = {},
  overrides: Partial<Io> = {},
) {
  const server = fakeServer(routes);
  const { io, stdout, stderr } = fakeIo({
    transport: server.transport,
    ...overrides,
  });
  const code = await runCli(argv, io);
  return {
    code,
    stdout: stdout(),
    stderr: stderr(),
    calls: server.calls,
  };
}

/** 監査の提案の一覧の見本。回数の多い順に、2つの案を持つ。 */
export function auditProposals(
  overrides: Partial<AuditProposals> = {},
): AuditProposals {
  return {
    audits: { total: 5, clean: 2, found: 3, unreadable: 0 },
    proposals: [
      {
        number: 3,
        title: "レビューに差分を渡す",
        stage: "レビュー",
        state: "candidate",
        count: 3,
        severity: "moderate",
        firstAt: "2026-12-01T01:00:00.000Z",
        lastAt: "2026-12-03T01:00:00.000Z",
        evidence: [
          {
            workItemId: "0192ce07-0000-7000-8000-000000000041",
            workItemNumber: 41,
            pullRequest: "acme/web#7",
            severity: "moderate",
            fixTarget: "ファクトリーの仕組み",
            at: "2026-12-03T01:00:00.000Z",
          },
          {
            workItemId: "0192ce07-0000-7000-8000-000000000038",
            workItemNumber: 38,
            pullRequest: null,
            severity: "minor",
            fixTarget: "両方",
            at: "2026-12-01T01:00:00.000Z",
          },
        ],
        workItem: null,
        recurrences: 0,
      },
      {
        number: 5,
        title: "テストの期待値を書き換えさせない",
        stage: "検証",
        state: "linked",
        count: 1,
        severity: "critical",
        firstAt: "2026-12-02T01:00:00.000Z",
        lastAt: "2026-12-02T01:00:00.000Z",
        evidence: [
          {
            workItemId: "0192ce07-0000-7000-8000-000000000040",
            workItemNumber: 40,
            pullRequest: "acme/api#12",
            severity: "critical",
            fixTarget: "ファクトリーの仕組み",
            at: "2026-12-02T01:00:00.000Z",
          },
        ],
        workItem: {
          id: "0192ce07-0000-7000-8000-000000000093",
          number: 93,
          status: "todo",
          finishedAt: null,
        },
        recurrences: 0,
      },
    ],
    ...overrides,
  };
}

/** 繰り返している失敗の見本。2つの失敗を持ち、1つ目だけが Claude Code の版を持つ。 */
export function repeatedFailures(
  overrides: Partial<RepeatedFailures> = {},
): RepeatedFailures {
  return {
    threshold: 3,
    groups: [
      {
        repository: "acme/web",
        failureKind: "checks_failed",
        failedCheck: "lint",
        runCount: 4,
        workItemCount: 2,
        lastFailedAt: "2026-12-03T01:00:00.000Z",
        claudeCodeVersions: ["2.1.348", "2.1.349"],
        evidence: [
          {
            workItemId: "0192ce07-8c4f-7d66-afec-2482b5c9b03c",
            runId: "0192ce07-8c4f-7d66-afec-2482b5c9b03d",
            attempt: 2,
            startedAt: "2026-12-03T00:00:00.000Z",
          },
          {
            workItemId: "0192ce07-8c4f-7d66-afec-2482b5c9b03e",
            runId: "0192ce07-8c4f-7d66-afec-2482b5c9b03f",
            attempt: 1,
            startedAt: "2026-12-02T00:00:00.000Z",
          },
        ],
      },
      {
        repository: "acme/api",
        failureKind: "setup_failed",
        failedCheck: null,
        runCount: 3,
        workItemCount: 3,
        lastFailedAt: "2026-12-02T10:00:00.000Z",
        claudeCodeVersions: [],
        evidence: [
          {
            workItemId: "0192ce07-8c4f-7d66-afec-2482b5c9b040",
            runId: "0192ce07-8c4f-7d66-afec-2482b5c9b041",
            attempt: 1,
            startedAt: "2026-12-02T09:00:00.000Z",
          },
        ],
      },
    ],
    ...overrides,
  };
}

/**
 * 設定の履歴の見本。新しい順に、ファクトリー全体の設定、プロダクトの拡張リポジトリ、ファクトリー自身が完全に消したプロダクトを持つ。
 */
export function settingChanges(
  overrides: Partial<SettingChanges> = {},
): SettingChanges {
  return {
    items: [
      {
        id: 3,
        scope: "product",
        targetId: "p-2",
        targetLabel: "Docs",
        key: "purged",
        before: null,
        after: null,
        changedAt: "2026-12-10T10:00:00.000Z",
        actor: "factory",
        entry: "factory",
      },
      {
        id: 2,
        scope: "product",
        targetId: "p-1",
        targetLabel: "Web",
        key: "extension",
        before: null,
        after: { fullName: "acme/ext", githubId: "R_1" },
        changedAt: "2026-12-10T09:30:00.000Z",
        actor: "human",
        entry: "api",
      },
      {
        id: 1,
        scope: "factory",
        targetId: null,
        targetLabel: null,
        key: "pullRequestReviewPosting",
        before: false,
        after: true,
        changedAt: "2026-12-09T22:00:00.000Z",
        actor: "human",
        entry: "mcp",
      },
    ],
    hasMore: false,
    ...overrides,
  };
}

/** マージの後に元の Issue が残っているタスクの見本。入れなかった部分を2つ持つ。 */
export function leftoverIssue(
  overrides: Partial<LeftoverIssue> = {},
): LeftoverIssue {
  return {
    id: "0192ce07-0000-7000-8000-000000000016",
    number: 16,
    title: "並べ替えを足す",
    productId: null,
    mergedAt: "2026-12-06T01:00:00.000Z",
    issue: {
      repository: "acme/web",
      number: 7,
      url: "https://github.com/acme/web/issues/7",
    },
    issueLeftover: {
      state: "open",
      closable: true,
      omissions: {
        kind: "listed",
        parts: [
          { part: "MARK-part", reason: "MARK-reason", decidedBy: "agent" },
          { part: "MARK-second", reason: null, decidedBy: "human" },
        ],
      },
      pullRequestUrl: "https://github.com/acme/web/pull/12",
    },
    ...overrides,
  };
}
