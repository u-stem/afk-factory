import { describe, expect, test } from "bun:test";

import type { OpenedSandbox } from "@/server/application/open-sandbox";
import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import type {
  RepoConfig,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRunControl } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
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
  createFakeRunLaunches,
  createFakeRunRecordings,
  createFakeRunRequirements,
  createFakeRunScreenshots,
  createFakeRunSessions,
  createFakeScreenshotFiles,
  NO_IMAGES,
  NO_MOCKUP_FORMAT,
  NO_OBJECTIONS_FORMAT,
} from "@/server/application/run-work-item-context.test-support";
import { INVESTIGATION_CONTINUE_PROMPT } from "@/server/application/run-work-item-investigation-prompts";
import { declaredPhases } from "@/server/application/run-work-item-pattern.test-support";
import { CONTINUE_PROMPT } from "@/server/application/run-work-item-prompts";
import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { KnownAuditProposal } from "@/server/domain/audit-proposal";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { NewWorkItem, WorkItem } from "@/server/domain/work-item";
import { INVESTIGATION_REPORT_FORMAT } from "@/server/infrastructure/investigation-report";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

const NOW = new Date("2026-12-10T09:00:00.000Z");
const SHA = "a".repeat(40);
const NONCE = "0190-nonce";
const CONFIG_PATH = ".afktory/config.json";
// プロダクトの拡張リポジトリと、着手の前の確かめが決めた、その先頭のコミット。
const EXTENSION = "acme/blog-kit";
const EXTENSION_SHA = "e".repeat(40);

// 監査が見つけた不具合から作るタスク。
const NEW_ITEM: NewWorkItem = {
  id: "item-fix",
  title: "",
  kind: "bug",
  description: "",
  productId: null,
  repository: null,
  source: "audit_defect",
  status: "todo",
  causedBy: null,
  pattern: null,
  createdAt: NOW,
  updatedAt: NOW,
};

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

// 着手の前の確かめが、拡張リポジトリの中身を判定した実行。コミットも、着手のときに書いてある。
const WITH_EXTENSION: Run = {
  ...RUN,
  extensionRepository: EXTENSION,
  extensionSha: EXTENSION_SHA,
};

// 準備を終えて、調査の途中で止まった実行。
const PAUSED_RUN: Run = {
  ...RUN,
  startSha: SHA,
  phase: "implementing",
  sessionId: "session-1",
  defaultBranch: "trunk",
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Why is the build slow?",
  kind: "investigation",
  description: "Look at the CI config.",
  productId: "product-1",
  repository: "acme/blog",
  status: "running",
  createdAt: NOW,
  updatedAt: NOW,
  position: 1,
  effectiveProductId: "product-1",
};

const CONFIG: RepoConfig = {
  setup: ["bun install"],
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

const PRODUCT_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  stage: "product",
  sha: EXTENSION_SHA,
  instructions: [{ name: "instructions.md", content: "product rules" }],
};

const SETUP_FACTORY_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  skills: [{ name: "initial-setup", source: "/bundled/initial-setup" }],
  reserved: ["initial-setup"],
};

// エージェントが、形に沿って返した報告。
const ANSWER: Omit<InvestigationReport, "unstructured" | "truncated"> = {
  overview: "Why the CI cache misses, and which workflow files were read.",
  conclusion: "The cache is cold on every run.",
  confidence: "medium",
  confidenceReason: "I read the workflow but did not run it.",
  findings: [
    {
      title: "No cache key",
      body: "The key is never set.",
      references: [".github/workflows/ci.yml:12"],
    },
  ],
  scope: ["Read .github/workflows/"],
  unverified: ["Whether the runners are shared"],
  nextSteps: ["Set the key"],
};

const REPORT: InvestigationReport = {
  ...ANSWER,
  unstructured: false,
  truncated: false,
};

function completed(structuredOutput: unknown, resultText = ""): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 1,
    resultText,
    structuredOutput,
    durationMs: 60_000,
    rateLimit: null,
  };
}

function stopped(
  kind:
    | "budget_exceeded"
    | "timed_out"
    | "error"
    | "sandbox_failed"
    | "usage_limited",
): AgentOutcome {
  return {
    kind,
    sessionId: "session-1",
    totalCostUsd: 1,
    detail: "secret agent words",
    durationMs: 60_000,
    rateLimit: null,
  };
}

// 形に沿った結果を、`json` の囲みの文にした結果。結果の文(前置き)を先に置く。形に沿った結果がなければ、そのまま。
function inText(outcome: AgentOutcome): AgentOutcome {
  if (outcome.kind !== "completed") return outcome;
  const { structuredOutput } = outcome;
  return {
    ...outcome,
    structuredOutput: undefined,
    resultText:
      structuredOutput === null || structuredOutput === undefined
        ? outcome.resultText
        : [
            outcome.resultText,
            "```json",
            JSON.stringify(structuredOutput),
            "```",
          ].join("\n"),
  };
}

type Options = {
  run?: Run;
  /** エージェントの結果。順に返す。 */
  outcomes?: readonly AgentOutcome[];
  /** 着手のコミットの設定のファイルの文面。省くと、ない。 */
  startConfig?: RepoConfigRead;
  /** VM を開いた結果。省くと、VM を使わないサーバー。 */
  opened?: OpenedSandbox;
  /** 通らないコマンド。省くと、どれも通る。 */
  failingCommand?: string;
  /** 作業のフォルダに、コミットがあるか。 */
  committed?: boolean;
  /** 作業のフォルダに、コミットしていない変更がないか。省くと、きれい。 */
  clean?: boolean;
  /** 作業のフォルダを消すときに投げる。 */
  removeFails?: boolean;
  /** patch を書くときに投げる。 */
  patchFails?: boolean;
  /** タスクを確認待ちか完了へ移せるか。省くと、移せる。 */
  moved?: boolean;
  /** タスク。省くと、`ITEM`。 */
  item?: WorkItem;
  /** 作業のフォルダが、残っているか。 */
  hasWorktree?: boolean;
  /** プロダクトの拡張リポジトリを読んだ結果。省くと、`PRODUCT_STAGE`。 */
  productStage?: ProductStageRead;
  /** リポジトリの拡張を読むときに投げる。 */
  repositoryStageError?: Error;
  /** リポジトリの拡張の指示。省くと、なし。 */
  repositoryInstructions?: StageExtensions["instructions"];
  repositoryMethods?: StageExtensions["methods"];
  /** いまある提案の番号。省くと、なし。 */
  proposalNumbers?: ReadonlySet<number>;
  /** 提案からタスクを足す処理が投げる例外。 */
  proposalItemsError?: Error;
  /** いまある提案。省くと空。 */
  proposals?: readonly KnownAuditProposal[];
  /** 同じ監査の、前の実行の報告。null は、報告を残さずに終わった実行。省くと、前の実行はない。 */
  earlierReports?: readonly (InvestigationReport | null)[];
  /** 見つけた不具合を、タスクにできないか。 */
  defectsLeft?: boolean;
  /** ファクトリーの設定。省くと、`DEFAULT_FACTORY_SETTINGS`。 */
  settings?: FactorySettings;
  /** 監査のタスクが見直す、マージのコミット。省くと、監査でない調査。 */
  auditedMerge?: string;
};

function setUp(options: Options = {}) {
  const updates: RunChanges[] = [];
  const events: string[] = [];
  const requests: AgentRequest[] = [];
  const commands: string[] = [];
  const statuses: { from: string; to: string; reason: string }[] = [];
  // 完了へ移した行の、移した担い手。
  const actors: string[] = [];
  const cleanups: RunCleanup[] = [];
  // 作業のフォルダを消し始めるときに、片付けの予定がいくつあったか。
  const cleanupsWhenRemoving: number[] = [];
  const patches: string[] = [];
  const written: MergedExtensions[] = [];
  const productReads: (readonly [string, string])[] = [];
  const repositoryReads: (readonly [string, string])[] = [];
  const logged: unknown[] = [];
  // 状態と同じ変更で渡された、指摘が提案に当たった記録。状態の変更ごとに1つ。渡さなかった変更は undefined。
  const sightings: (readonly AuditSighting[] | undefined)[] = [];
  const addedItems: (readonly NewWorkItem[] | undefined)[] = [];
  let hurried = 0;
  // 繰り返し挙がった提案からタスクを足す処理が呼ばれたときの、それまでの出来事の数。
  const proposalChecks: number[] = [];
  const unreadables: (number | undefined)[] = [];
  const logs: string[] = [];
  const mcpTargets: { id: string; repository: string }[] = [];
  const outcomes = [...(options.outcomes ?? [])];
  const run = options.run ?? RUN;
  const fixedRead: RepoConfigRead = options.startConfig ?? { kind: "missing" };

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
        events.push("update");
        updates.push(changes);
        return true;
      },
      lastPushedSha: () => null,
      listConflictResolutions: () => [],
      listPullRequestCreations: () => [],
      listRevisionPushes: () => [],
      prBodies: () => [],
      prBodyHead: () => null,
      listByWorkItem: () =>
        (options.earlierReports ?? []).map((report) => ({ ...RUN, report })),
      targetShas: () => [],
    },
    runSessions: createFakeRunSessions(),
    runLaunches: createFakeRunLaunches(),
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
    screenshotFiles: createFakeScreenshotFiles(),
    runScreenshots: createFakeRunScreenshots(),
    claimChecks: createFakeClaimChecks(),
    workLog: {
      read: async () => ({ lines: [], headCut: false }),
      countSummaries: async () => 0,
    },
    launchRecords: { listByWorkItem: () => new Map() },
    mergedAudits: { findAuditedMergeCommit: () => options.auditedMerge },
    runRequirements: createFakeRunRequirements(),
    requirementsRedos: createFakeGateRedos(),
    runDesigns: createFakeRunDesigns(),
    designRefutations: createFakeDesignRefutations(createFakeRunDesigns()),
    designRefutationFormat: NO_OBJECTIONS_FORMAT,
    designMockups: createFakeDesignMockups(),
    replaceFile: async () => {},
    ...NO_IMAGES,
    designMockupFormat: NO_MOCKUP_FORMAT,
    ...createFakeOverviews(),
    designRedos: createFakeGateRedos(),
    mockupRevisions: createFakeMockupRevisions(),
    inputRequests: {
      findByContinuationRunId: () => undefined,
      continuedEntriesOn: () => [],
    },
    workItems: {
      finish: (_id, from, to, change) => {
        events.push(`status ${to}`);
        statuses.push({ from, to, reason: String(change.reason) });
        sightings.push(change.auditSightings);
        addedItems.push(change.addedItems);
        unreadables.push(change.auditUnreadable);
        actors.push(change.actor);
        if (options.moved === false) return false;
        if (change.run !== undefined) updates.push(change.run);
        if (change.cleanup?.kind === "schedule") {
          cleanups.push(change.cleanup.cleanup);
        }
        return true;
      },
      parkForInput: () => false,
      findById: (id) => (id === ITEM.id ? (options.item ?? ITEM) : undefined),
      setStatus: (_id, from, to, change) => {
        events.push(`status ${to}`);
        statuses.push({ from, to, reason: String(change.reason) });
        sightings.push(change.auditSightings);
        addedItems.push(change.addedItems);
        unreadables.push(change.auditUnreadable);
        if (options.moved === false && to === "reported") return false;
        if (change.run !== undefined) updates.push(change.run);
        // 状態と同じトランザクションで、片付けの予定が書かれる。
        if (change.cleanup?.kind === "schedule") {
          cleanups.push(change.cleanup.cleanup);
        }
        return true;
      },
    },
    settings: { get: () => options.settings ?? DEFAULT_FACTORY_SETTINGS },
    git: {
      sync: async () => ({ ok: true, defaultBranch: "trunk", sha: SHA }),
      branchTaken: async () => false,
      readFile: async (_fullName, _sha, path) =>
        path === CONFIG_PATH ? "config" : undefined,
      listFiles: async () => [],
      listPaths: async () => [],
      exportDirectory: async () => {},
      createWorktree: async () => {
        events.push("createWorktree");
        return true;
      },
      hasWorktree: async () => options.hasWorktree ?? true,
      removeWorktree: async () => {
        events.push("removeWorktree");
        cleanupsWhenRemoving.push(cleanups.length);
        if (options.removeFails === true) throw new Error("locked");
      },
      currentBranch: async () => RUN.branch,
      commitsBetween: async () =>
        options.committed === true
          ? [{ sha: "c".repeat(40), message: "x" }]
          : [],
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      branchHead: async () =>
        options.committed === true ? "c".repeat(40) : undefined,
      isClean: async () => options.clean ?? true,
      changesSince: async () => {
        throw new Error("an investigation is not verified");
      },
      writePatch: async (_path, _base, file) => {
        events.push("writePatch");
        patches.push(file);
        if (options.patchFails === true) throw new Error("disk full");
      },
      treeDiff: async () => [],
      writeTextDiff: async () => "",
      fullContextDiff: async () => "",
      textDiff: async () =>
        "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const isReady = 0;\n+const isReady = 1;\n",
      listSymlinks: async () => [],
      readBlob: async () => ({ kind: "text", text: "" }),
      readTreeFile: async () => ({ kind: "absent" }),
      blobSizes: async () => new Map(),
      mergeForResolution: async () => ({
        kind: "clean",
        mergeCommit: "0".repeat(40),
      }),
      conflictMarkerPaths: async () => [],
      nameUses: async (_fullName, commit, names) =>
        names.map((name) => ({ name, path: `src/${commit}.ts`, line: 7 })),
      firstParent: async () => "c".repeat(40),
      sealMerge: async () => "0".repeat(40),
      readIdentity: async () => ({ name: "A", email: "a@example.com" }),
      readCommitObject: async () => "",
      supportsMergeResolution: async () => true,
      changedPaths: async () => [],
      isAncestor: async () => false,
      mergeBase: async () => undefined,
      fetchPullRequestHead: async () => ({ ok: false, detail: "unused" }),
      restoreWorktree: async () => {},
      isIgnored: async () => false,
    },
    openConfinement: async () => ({ ok: false, detail: "unused" }),
    openSandbox:
      options.opened &&
      (async () => options.opened ?? { ok: false, detail: "unused" }),
    commands: {
      run: async (_cwd, command) => {
        commands.push(command);
        return command === options.failingCommand
          ? { ok: false, output: "it broke" }
          : { ok: true, output: "" };
      },
    },
    agentVersion: { read: async () => null },
    agent: {
      run: async (request) => {
        events.push("agent");
        requests.push(request);
        const outcome = outcomes.shift() ?? completed(ANSWER, "Done.");
        if (outcome.sessionId !== null)
          request.onInit({
            sessionId: outcome.sessionId,
            claudeCodeVersion: null,
            model: null,
          });
        // キャッシュを読む起動は、形を渡さず、`json` の囲みの文で答える。
        return request.denyToolCalls === true ? inText(outcome) : outcome;
      },
    },
    pullRequests: {
      addLabel: async () => ({ ok: true, detail: "" }),
      commentWithFiles: async () => ({ ok: true, detail: "" }),
      push: async () => {
        throw new Error("an investigation pushes nothing");
      },
      create: async () => {
        throw new Error("an investigation opens no pull request");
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
        throw new Error("an investigation is not scanned");
      },
      scanText: async () => {
        throw new Error("an investigation is not scanned");
      },
    },
    packageRegistry: {
      lookup: async () => ({ kind: "missing" }),
      readRecord: async () => ({ kind: "missing" }),
    },
    packageRanges: SEMVER_RANGES,
    readOriginRequest: () => null,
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
      findRepository: () => undefined,
      listIntakeProducts: () => ({ products: [], unreadable: [] }),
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
            tools: ["Bash", "Edit"],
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
    cleanups: {
      schedule: (cleanup) => {
        events.push("schedule");
        cleanups.push(cleanup);
      },
      take: (runId) => {
        events.push(`take ${runId}`);
        const index = cleanups.findIndex((cleanup) => cleanup.runId === runId);
        return index < 0 ? undefined : cleanups.splice(index, 1)[0];
      },
    },
    control: createRunControl(),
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
      logs.push(message);
    },
    auditProposals: {
      known: () => options.proposals ?? [],
      numbers: () => options.proposalNumbers ?? new Set<number>(),
    },
    makeDefectItems: (_audit, defects) =>
      options.defectsLeft === true
        ? { items: [], left: defects.length }
        : {
            items: defects.map(({ title }) => ({
              ...NEW_ITEM,
              title,
            })),
            left: 0,
          },
    addProposalItems: () => {
      proposalChecks.push(events.length);
      if (options.proposalItemsError !== undefined) {
        throw options.proposalItemsError;
      }
    },
    onItemsAdded: () => {
      hurried += 1;
    },
    readProductStage: async (_git, fullName, sha) => {
      productReads.push([fullName, sha]);
      return options.productStage ?? { ok: true, stage: PRODUCT_STAGE };
    },
    readRepositoryStage: async (_git, fullName, sha) => {
      repositoryReads.push([fullName, sha]);
      if (options.repositoryStageError !== undefined) {
        throw options.repositoryStageError;
      }
      return {
        ...FACTORY_STAGE,
        stage: "repository",
        sha: SHA,
        instructions: options.repositoryInstructions ?? [],
        methods: options.repositoryMethods ?? [],
      };
    },
    factoryStage: FACTORY_STAGE,
    factorySetupStage: SETUP_FACTORY_STAGE,
    factoryMcpServers: (target) => {
      mcpTargets.push(target);
      return { "afk-github": { url: "http://127.0.0.1/agent-mcp" } };
    },
    factoryPrTemplate: "factory template",
    parseRepoConfig: (text) =>
      text === "config" ? fixedRead : { kind: "missing" },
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
    investigationReport: INVESTIGATION_REPORT_FORMAT,
    // このタスクの流れは、レビューを使わない。
    reviewReport: { jsonSchema: "{}", parse: () => undefined },
    reviewCoordination: { jsonSchema: "{}", parse: () => undefined },
    reviewTriage: { jsonSchema: "{}", parse: () => undefined },
    pullRequestIntake: {
      findByWorkItem: () => undefined,
      adoptKeptRelabel: () => {},
    },
    reviewPullRequests: {
      readPullRequest: async () => ({ ok: true, value: null }),
      readHeadChecks: async () => ({ ok: true, value: null }),
      readJobLog: async () => ({ ok: true, value: null }),
    },
    reviews: {
      record: () => {},
      findByRunId: () => undefined,
      findRereview: () => ({ trigger: "label", replies: [], previous: null }),
      changeMode: () => {},
      recordPrevious: () => {},
      settle: () => {},
      beginReads: () => {},
      endReads: () => {},
      recordChanges: () => {},
      markDiffRead: () => {},
    },
    wait: async () => {},
  });

  return {
    start: () => runWorkItem(RUN.id),
    updates,
    events,
    requests,
    commands,
    statuses,
    actors,
    cleanups,
    cleanupsWhenRemoving,
    patches,
    written,
    productReads,
    repositoryReads,
    mcpTargets,
    logged,
    sightings,
    addedItems,
    hurried: () => hurried,
    // 呼ばれた時点で、最後に起きていた出来事。
    beforeProposalItems: () => proposalChecks.map((count) => events[count - 1]),
    unreadables,
    logs,
    latest: (): RunChanges =>
      updates.reduce<RunChanges>(
        (all, changes) => ({ ...all, ...changes }),
        {},
      ),
  };
}

describe("an investigation", () => {
  describe("the end of a run that wrote a report", () => {
    test("saves the report and moves the item to reported in one status change", async () => {
      const world = setUp({
        outcomes: [completed(null, "Looked."), completed(ANSWER)],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "reported", reason: "reported" },
      ]);
    });

    test("writes the run as succeeded with the report and the finish time", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.latest()).toEqual(
        expect.objectContaining({
          result: "succeeded",
          report: REPORT,
          finishedAt: NOW,
        }),
      );
    });

    test("removes the work tree after the status is written", async () => {
      const world = setUp();

      await world.start();

      expect(world.events.slice(-3)).toEqual([
        "status reported",
        "removeWorktree",
        "take run-1",
      ]);
    });

    test("never pushes, opens a pull request or scans (the fakes throw)", async () => {
      const world = setUp();

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
    });

    test("does not save a patch when the work tree has no change", async () => {
      const world = setUp();

      await world.start();

      expect(world.patches).toEqual([]);
    });

    test("saves a patch before the status when the agent committed", async () => {
      const world = setUp({ committed: true });

      await world.start();

      expect(world.patches).toEqual(["/data/runs/run-1/changes.patch"]);
    });

    test("saves a patch when the work tree has an edit that is not committed", async () => {
      const world = setUp({ clean: false });

      await world.start();

      expect(world.patches).toEqual(["/data/runs/run-1/changes.patch"]);
    });

    test("saves the patch before it writes the status", async () => {
      const world = setUp({ committed: true });

      await world.start();

      expect(
        world.events.indexOf("writePatch") <
          world.events.indexOf("status reported"),
      ).toBe(true);
    });

    test("fails the run when the patch cannot be saved, and does not report", async () => {
      const world = setUp({ committed: true, patchFails: true });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "failed", reason: "agent_error" },
      ]);
    });

    test("registers the cleanup in the same status change, before it removes the work tree", async () => {
      const world = setUp();

      await world.start();

      expect(world.cleanupsWhenRemoving).toEqual([1]);
    });

    test("takes the cleanup back once the work tree is removed", async () => {
      const world = setUp();

      await world.start();

      expect(world.cleanups).toEqual([]);
    });

    test("does not take the cleanup back when the work tree cannot be removed", async () => {
      const world = setUp({ removeFails: true });

      await world.start();

      expect(world.events.filter((event) => event.startsWith("take"))).toEqual(
        [],
      );
    });

    test("registers the cleanup when the item moved before the report was written", async () => {
      const world = setUp({ moved: false, removeFails: true });

      await world.start();

      expect(world.cleanups.map((cleanup) => cleanup.runId)).toEqual(["run-1"]);
    });

    test("keeps the run succeeded and schedules the cleanup when the work tree cannot be removed", async () => {
      const world = setUp({ removeFails: true });

      await world.start();

      expect([
        world.statuses.map((status) => status.to),
        world.cleanups,
      ]).toEqual([
        ["reported"],
        [
          {
            runId: "run-1",
            repository: "acme/blog",
            branch: "chore/afk-12",
            removeRunFolder: false,
            dueAtMs: NOW.getTime(),
          },
        ],
      ]);
    });

    test("keeps the report on the run when the item moved before the report was written", async () => {
      const world = setUp({ moved: false });

      await world.start();

      expect(world.updates.at(-1)).toMatchObject({
        result: "succeeded",
        report: REPORT,
        failureDetail: "work item moved before the report was written",
      });
    });
  });

  describe("the methods of the repository", () => {
    const REPLACED = [{ name: "afk-design-data.md", content: "our way" }];

    test.each([
      ["leaves them out of an audit, which stays apart from", "audit", []],
      ["hands them to an ordinary investigation with", "ui", REPLACED],
    ] as const)("%s the settings of the maker", async (_c, source, methods) => {
      const world = setUp({
        item: { ...ITEM, source },
        repositoryMethods: REPLACED,
      });

      await world.start();

      expect(world.written[0]?.methods).toEqual([...methods]);
    });
  });

  describe("the end of an audit", () => {
    const AUDIT_ITEM: WorkItem = { ...ITEM, source: "audit" };
    const CLEAN_ANSWER = {
      ...ANSWER,
      conclusion: "問題なし。差分は頼みのとおりでした",
      findings: [],
    };
    const FOUND_ANSWER = {
      ...ANSWER,
      conclusion: "指摘あり。1件の欠陥を見つけました",
      findings: [
        {
          title: "【中】 A boundary is not checked",
          body: "防げた段: レビュー\n直す所: ファクトリーの仕組み",
          references: ["src/a.ts:1"],
        },
      ],
    };

    describe("the proposals that it is shown", () => {
      const PROPOSAL: KnownAuditProposal = {
        number: 4,
        title: "Show the diff to the review",
        stage: "レビュー",
        aspect: null,
        count: 1,
        lastSeenAt: NOW,
        createdAt: NOW,
      };
      const LINE = "#4 [レビュー] Show the diff to the review";

      const promptsOf = async (item: WorkItem) => {
        const world = setUp({
          item,
          proposals: [PROPOSAL],
          outcomes: [
            completed(null),
            completed(null, "not in the form"),
            completed(CLEAN_ANSWER),
          ],
        });
        await world.start();
        return world.requests.map(({ prompt }) => prompt.includes(LINE));
      };

      test("come with the first request for the report only", async () => {
        expect(await promptsOf(AUDIT_ITEM)).toEqual([false, true, false]);
      });

      test("come with the request for the report of an audit that stopped there", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          run: { ...PAUSED_RUN, phase: "reporting" },
          proposals: [PROPOSAL],
          outcomes: [completed(CLEAN_ANSWER)],
        });

        await world.start();

        expect(world.requests.map(({ prompt }) => prompt)).toEqual([
          expect.stringContaining(LINE),
        ]);
      });

      test("are left out of an investigation that is no audit", async () => {
        expect(await promptsOf(ITEM)).toEqual([false, false, false]);
      });
    });

    test("finishes an audit with no problem from running to done in one status change", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [completed(null, "Looked."), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "done", reason: "audit_clean" },
      ]);
    });

    test("records the factory as the one that finished it", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [completed(null), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.actors).toEqual(["factory"]);
    });

    test("never passes through reported", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [completed(null), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.events).not.toContain("status reported");
    });

    test("keeps the report on the run that finished the audit", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [completed(null), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.latest()).toEqual(
        expect.objectContaining({
          result: "succeeded",
          report: {
            ...REPORT,
            conclusion: CLEAN_ANSWER.conclusion,
            findings: [],
          },
          finishedAt: NOW,
        }),
      );
    });

    test("registers the cleanup in the same status change", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [completed(null), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.cleanupsWhenRemoving).toEqual([1]);
    });

    test("keeps the report on the run when the item moved before it was finished", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        moved: false,
        outcomes: [completed(null), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.updates.at(-1)).toMatchObject({
        result: "succeeded",
        failureDetail: "work item moved before the report was written",
      });
    });

    test("leaves an audit that has a finding to a person, as reported", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [completed(null), completed(FOUND_ANSWER)],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "reported", reason: "reported" },
      ]);
    });

    describe("an audit whose findings are all recorded", () => {
      const FACTORY = "防げた段: レビュー\n直す所: ファクトリーの仕組み";
      const PRODUCT = "防げた段: 実装\n直す所: プロダクトのコード";

      function finding(
        proposal: string,
        options: { title?: string; head?: string } = {},
      ) {
        return {
          title: options.title ?? "【中】 A boundary is not checked",
          body: `${options.head ?? FACTORY}\n提案: ${proposal}\n\nThe check is missing.`,
          references: ["src/a.ts:1"],
        };
      }

      function found(...findings: ReturnType<typeof finding>[]) {
        return { ...FOUND_ANSWER, findings };
      }

      function endOf(...findings: ReturnType<typeof finding>[]) {
        return setUp({
          item: AUDIT_ITEM,
          proposalNumbers: new Set([4]),
          outcomes: [completed(null), completed(found(...findings))],
        });
      }

      test("finishes the audit from running to done with the reason of the record", async () => {
        const world = endOf(finding("新規: 検証を足す"));

        await world.start();

        expect(world.statuses).toEqual([
          { from: "running", to: "done", reason: "audit_recorded" },
        ]);
      });

      test("finishes an audit that found a defect of the product", async () => {
        const world = endOf(finding("なし", { head: PRODUCT }), finding("#4"));

        await world.start();

        expect(world.statuses).toEqual([
          { from: "running", to: "done", reason: "audit_recorded" },
        ]);
      });

      test("records the factory as the one that finished it", async () => {
        const world = endOf(finding("#4"));

        await world.start();

        expect(world.actors).toEqual(["factory"]);
      });

      test("never passes through reported", async () => {
        const world = endOf(finding("#4"));

        await world.start();

        expect(world.events).not.toContain("status reported");
      });

      test("records the proposals in the same status change", async () => {
        const world = endOf(finding("#4"), finding("新規: 検証を足す"));

        await world.start();

        expect(
          world.sightings[0]?.map((sighting) => sighting.proposal),
        ).toEqual([
          { kind: "existing", number: 4 },
          { kind: "new", title: "検証を足す" },
        ]);
      });

      test("keeps the report on the run that finished the audit", async () => {
        const world = endOf(finding("#4"));

        await world.start();

        const run = world.latest();
        expect({
          result: run?.result,
          conclusion: run?.report?.conclusion,
          finishedAt: run?.finishedAt,
        }).toEqual({
          result: "succeeded",
          conclusion: FOUND_ANSWER.conclusion,
          finishedAt: NOW,
        });
      });

      test("keeps the report on the run when the item moved before it was finished", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          moved: false,
          proposalNumbers: new Set([4]),
          outcomes: [completed(null), completed(found(finding("#4")))],
        });

        await world.start();

        expect(world.updates.at(-1)).toMatchObject({
          failureDetail: "work item moved before the report was written",
        });
      });

      test("finishes it however many new proposals its findings make", async () => {
        const world = endOf(
          finding("新規: A"),
          finding("新規: B"),
          finding("新規: C"),
          finding("新規: D"),
        );

        await world.start();

        expect(world.statuses.map((status) => status.reason)).toEqual([
          "audit_recorded",
        ]);
      });

      test("finishes it when a run that was paused is continued", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          run: { ...PAUSED_RUN, attempt: 2, phase: "reporting" },
          proposalNumbers: new Set([4]),
          outcomes: [completed(found(finding("#4")))],
        });

        await world.start();

        expect(world.statuses.map((status) => status.reason)).toEqual([
          "audit_recorded",
        ]);
      });

      test.each([
        ["a critical finding", [finding("#4", { title: "【重大】 A hole" })]],
        ["a finding without a proposal", [finding("なし")]],
        ["a finding that could not be read", [finding("#9")]],
        [
          "a second line of the target below the first three lines",
          [
            {
              ...finding("#4"),
              body: `${FACTORY}\n提案: #4\n\n直す所: プロダクトのコード`,
            },
          ],
        ],
        [
          "a sentence after the number of the proposal",
          [finding("#4 (本番の認証バイパスは別件)")],
        ],
        [
          "a stage that is not applicable",
          [
            finding("#4", {
              head: "防げた段: 該当なし\n直す所: ファクトリーの仕組み",
            }),
          ],
        ],
        [
          "the word of the critical weight in the heading",
          [finding("#4", { title: "【軽微】【重大】認証を迂回できる" })],
        ],
      ])("leaves the audit to a person with %s", async (_case, findings) => {
        const world = endOf(...findings);

        await world.start();

        expect(world.statuses).toEqual([
          { from: "running", to: "reported", reason: "reported" },
        ]);
      });

      test("leaves an audit that is not an investigation of an audit to a person", async () => {
        const world = setUp({
          proposalNumbers: new Set([4]),
          outcomes: [completed(null), completed(found(finding("#4")))],
        });

        await world.start();

        expect(world.statuses).toEqual([
          { from: "running", to: "reported", reason: "reported" },
        ]);
      });

      test("leaves an audit with a low confidence to a person", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          proposalNumbers: new Set([4]),
          outcomes: [
            completed(null),
            completed({ ...found(finding("#4")), confidence: "low" }),
          ],
        });

        await world.start();

        expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
      });
    });

    test("finishes an audit with no problem when a run that was paused is continued", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        run: { ...PAUSED_RUN, attempt: 2, phase: "reporting" },
        outcomes: [completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "done", reason: "audit_clean" },
      ]);
    });

    describe("the defects of the product code", () => {
      const FOUND = {
        ...FOUND_ANSWER,
        findings: [
          {
            title: "【中】 Saving twice loses the text",
            body: "防げた段: 実装\n直す所: プロダクトのコード\n提案: なし\n\nPress save twice.",
            references: ["src/a.ts:1"],
          },
        ],
      };

      test("adds their tasks in the status change that moves the item", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [completed(null), completed(FOUND)],
        });

        await world.start();

        expect(world.addedItems).toEqual([
          [expect.objectContaining({ title: "Saving twice loses the text" })],
        ]);
      });

      test("hurries the start of the added tasks once", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [completed(null), completed(FOUND)],
        });

        await world.start();

        expect(world.hurried()).toBe(1);
      });

      test.each([
        ["nothing was found", CLEAN_ANSWER, true],
        ["the item moved before the report was written", FOUND, false],
      ] as const)("hurries nothing when %s", async (_case, answer, moved) => {
        const world = setUp({
          item: AUDIT_ITEM,
          moved,
          outcomes: [completed(null), completed(answer)],
        });

        await world.start();

        expect(world.hurried()).toBe(0);
      });

      describe("that became no task", () => {
        const FOUND_BEFORE = {
          ...REPORT,
          findings: FOUND.findings,
        };

        test("leaves the audit to a person", async () => {
          const world = setUp({
            item: AUDIT_ITEM,
            defectsLeft: true,
            outcomes: [completed(null), completed(FOUND)],
          });

          await world.start();

          expect(world.statuses.at(-1)?.to).toBe("reported");
        });

        test("tells how many they are in the log", async () => {
          const world = setUp({
            item: AUDIT_ITEM,
            defectsLeft: true,
            outcomes: [completed(null), completed(FOUND)],
          });

          await world.start();

          expect(world.logs).toContain(
            "Added no work item for 1 defect(s) in the report of run run-1",
          );
        });

        test("adds no second task when an earlier report of the audit found a defect", async () => {
          const world = setUp({
            item: AUDIT_ITEM,
            earlierReports: [null, FOUND_BEFORE],
            outcomes: [completed(null), completed(FOUND)],
          });

          await world.start();

          expect([world.addedItems, world.statuses.at(-1)?.to]).toEqual([
            [[]],
            "reported",
          ]);
        });

        test("adds the tasks when the earlier report found none", async () => {
          const world = setUp({
            item: AUDIT_ITEM,
            earlierReports: [{ ...REPORT, findings: [] }],
            outcomes: [completed(null), completed(FOUND)],
          });

          await world.start();

          expect(world.addedItems[0]).toHaveLength(1);
        });
      });

      test("passes nothing for an investigation that is not an audit", async () => {
        const world = setUp({
          outcomes: [completed(null), completed(FOUND)],
        });

        await world.start();

        expect(world.addedItems).toEqual([undefined]);
      });
    });

    describe("the tasks of the proposals that keep coming", () => {
      const outcomes = () => [completed(null), completed(CLEAN_ANSWER)];

      test("are looked for after the report of an audit was written", async () => {
        const world = setUp({ item: AUDIT_ITEM, outcomes: outcomes() });

        await world.start();

        expect(world.beforeProposalItems()).toEqual(["status done"]);
      });

      test("are not looked for after an investigation that is no audit", async () => {
        const world = setUp({ outcomes: outcomes() });

        await world.start();

        expect(world.beforeProposalItems()).toEqual([]);
      });

      test("are not looked for when the audit moved before its report was written", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          moved: false,
          outcomes: outcomes(),
        });

        await world.start();

        expect(world.beforeProposalItems()).toEqual([]);
      });

      test("leave the run succeeded when adding them fails", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          proposalItemsError: new Error("disk full"),
          outcomes: outcomes(),
        });

        await world.start();

        expect(world.latest().result).toBe("succeeded");
      });

      test("log the failure when adding them fails", async () => {
        const proposalItemsError = new Error("disk full");
        const world = setUp({
          item: AUDIT_ITEM,
          proposalItemsError,
          outcomes: outcomes(),
        });

        await world.start();

        expect(world.logged).toEqual([
          [
            `Failed to add the work items of the audit proposals after run ${RUN.id}`,
            proposalItemsError,
          ],
        ]);
      });
    });

    describe("the improvement proposals of the findings", () => {
      const LINES = "防げた段: レビュー\n直す所: ファクトリーの仕組み";

      function finding(proposal: string, title = "【中】 A boundary") {
        return {
          title,
          body: `${LINES}\n提案: ${proposal}\n\nThe check is missing.`,
          references: ["src/a.ts:1"],
        };
      }

      function foundWith(...findings: ReturnType<typeof finding>[]) {
        return { ...FOUND_ANSWER, findings };
      }

      test("passes the proposal that a finding chose, in the status change that moves the item", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          proposalNumbers: new Set([4]),
          outcomes: [completed(null), completed(foundWith(finding("#4")))],
        });

        await world.start();

        expect(world.sightings).toEqual([
          [
            {
              index: 0,
              severity: "moderate",
              stage: "レビュー",
              target: "ファクトリーの仕組み",
              proposal: { kind: "existing", number: 4 },
              aspect: null,
            },
          ],
        ]);
      });

      test("passes a new proposal with its title", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [
            completed(null),
            completed(foundWith(finding("新規: 検証を足す"))),
          ],
        });

        await world.start();

        expect(world.sightings[0]?.[0]?.proposal).toEqual({
          kind: "new",
          title: "検証を足す",
        });
      });

      test("passes an empty list for an audit that finished as clean, so that an earlier list is cleared", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [completed(null), completed(CLEAN_ANSWER)],
        });

        await world.start();

        expect(world.sightings).toEqual([[]]);
      });

      test("does not pass the number of a proposal that does not exist", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          proposalNumbers: new Set([4]),
          outcomes: [completed(null), completed(foundWith(finding("#9")))],
        });

        await world.start();

        expect(world.sightings).toEqual([[]]);
      });

      test("logs how many findings could not be read", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [
            completed(null),
            completed(foundWith(finding("#9"), finding("検討中"))),
          ],
        });

        await world.start();

        expect(world.logs).toEqual([
          "Could not read the improvement proposal of 2 finding(s) in the report of run run-1",
        ]);
      });

      test("passes the number of findings that could not be read with the proposals", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [
            completed(null),
            completed(
              foundWith(finding("#9"), finding("検討中"), finding("なし")),
            ),
          ],
        });

        await world.start();

        expect(world.unreadables).toEqual([2]);
      });

      test("passes zero for an audit that finished as clean", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [completed(null), completed(CLEAN_ANSWER)],
        });

        await world.start();

        expect(world.unreadables).toEqual([0]);
      });

      test("passes no number for an investigation that is not an audit", async () => {
        const world = setUp({
          outcomes: [completed(null), completed(foundWith(finding("#4")))],
        });

        await world.start();

        expect(world.unreadables).toEqual([undefined]);
      });

      test("logs nothing when the item moved before the report was written", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          moved: false,
          outcomes: [completed(null), completed(foundWith(finding("#9")))],
        });

        await world.start();

        expect(world.logs).toEqual([]);
      });

      test("logs nothing when every finding could be read", async () => {
        const world = setUp({
          item: AUDIT_ITEM,
          outcomes: [completed(null), completed(foundWith(finding("なし")))],
        });

        await world.start();

        expect(world.logs).toEqual([]);
      });

      test("passes nothing for an investigation that is not an audit", async () => {
        const world = setUp({
          outcomes: [completed(null), completed(foundWith(finding("#4")))],
        });

        await world.start();

        expect(world.sightings).toEqual([undefined]);
      });
    });

    test("leaves an audit that lists a note as a finding to a person", async () => {
      const note = {
        title: "指摘なし: 認可の確認",
        body: "The checks are in place.",
        references: [],
      };
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [
          completed(null),
          completed({ ...CLEAN_ANSWER, findings: [note] }),
        ],
      });

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
    });

    test("leaves an audit whose report has no form to a person", async () => {
      const world = setUp({
        item: AUDIT_ITEM,
        outcomes: [
          completed(null, "問題なし"),
          completed(null, ""),
          completed(null, ""),
        ],
      });

      await world.start();

      expect(world.statuses.map((status) => status.to)).toEqual(["reported"]);
    });

    test("leaves an investigation that did not come from an audit to a person even when it says no problem", async () => {
      const world = setUp({
        outcomes: [completed(null), completed(CLEAN_ANSWER)],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "reported", reason: "reported" },
      ]);
    });
  });

  describe("the phases", () => {
    test("writes the investigation phase, then the reporting phase", async () => {
      const world = setUp();

      await world.start();

      expect(
        world.updates.flatMap((changes) =>
          changes.phase === undefined ? [] : [changes.phase],
        ),
      ).toEqual(["preparing", "implementing", "reporting"]);
    });

    test("writes the phases that the investigation pattern declares", async () => {
      const world = setUp();

      await world.start();

      expect(
        world.updates.flatMap((changes) =>
          changes.phase === undefined ? [] : [changes.phase],
        ),
      ).toEqual([...declaredPhases("investigation")]);
    });
  });

  describe("the model of each launch", () => {
    const OVERRIDDEN: FactorySettings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      planModel: "haiku",
      reviewModel: "sonnet",
      textModel: "fable",
    };

    test("runs the investigation and the report on the base model", async () => {
      const world = setUp({
        outcomes: [completed(null), completed(ANSWER)],
        settings: OVERRIDDEN,
      });

      await world.start();

      expect(world.requests.map((request) => request.model)).toEqual([
        "opus",
        "opus",
      ]);
    });

    test("runs the second ask for the report on the base model too", async () => {
      const world = setUp({
        outcomes: [completed(null), completed({ nope: 1 }), completed(ANSWER)],
        settings: OVERRIDDEN,
      });

      await world.start();

      expect(world.requests.map((request) => request.model)).toEqual([
        "opus",
        "opus",
        "opus",
      ]);
    });
  });

  describe("the phase of each launch", () => {
    test("records implementing for the investigation and reporting for the report", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "reporting",
      ]);
    });
  });

  describe("the agent", () => {
    test("keeps the tools of the work in the report call", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.expected).toEqual(world.requests[0]?.expected);
    });

    test("denies the tool calls of the report call only", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.denyToolCalls)).toEqual([
        undefined,
        true,
      ]);
    });

    test("asks for the report without a schema", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
        null,
      ]);
    });

    test("asks for the report in a json block", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "- 答えは、`json` の囲み1つだけにしてください。",
      );
    });

    test("tells the agent not to commit and not to push, and fences the title and the description", async () => {
      const world = setUp();

      await world.start();

      const prompt = world.requests[0]?.prompt ?? "";
      expect([
        prompt.includes("コミットしないでください"),
        prompt.includes(`<work-item-title-${NONCE}>`),
        prompt.includes(`<work-item-description-${NONCE}>`),
      ]).toEqual([true, true, true]);
    });

    test("hands an audit the uses of the names that the merge changed", async () => {
      const world = setUp({ auditedMerge: "d".repeat(40) });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        `isReady: src/${"d".repeat(40)}.ts:7`,
      );
    });

    test("tells the agent the shape of the report it will be asked for", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain("src/foo/bar.ts:42");
    });

    test("tells the agent how the confidence is decided", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain("確信度");
    });

    test("hands the GitHub-reading MCP server to the investigation", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.expected.mcpServers).toEqual(["afk-github"]);
    });

    test("hands the same MCP server to the report call, which denies every call", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.expected.mcpServers).toEqual(["afk-github"]);
    });

    test("asks for the MCP server with the run and its repository", async () => {
      const world = setUp();

      await world.start();

      expect(world.mcpTargets).toEqual([
        expect.objectContaining({ id: "run-1", repository: "acme/blog" }),
      ]);
    });

    test("passes the factory stage, not the setup stage", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().extensions).not.toContain("initial-setup");
    });

    test("does not run the commands of verification", async () => {
      const world = setUp();

      await world.start();

      expect(world.commands).toEqual([]);
    });
  });

  describe("the extension stages", () => {
    test("layers the product between the factory and the repository, without a config file", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        repositoryInstructions: [
          { name: "CLAUDE.md", content: "repository rules" },
        ],
      });

      await world.start();

      expect(world.written[0]?.instructions.work).toBe(
        "## ファクトリーの本体\n\nfactory rules\n\n## プロダクトの拡張\n\nproduct rules\n\n## リポジトリの拡張\n\nrepository rules\n\n見出しどうしで指示が食い違うときは、「ファクトリーの本体」の指示を、ほかの見出しの指示より優先してください。「プロダクトの拡張」と「リポジトリの拡張」の指示が食い違うときは、「リポジトリの拡張」の指示を優先してください。",
      );
    });

    test("reads the product extension at the commit the start pinned", async () => {
      const world = setUp({ run: WITH_EXTENSION });

      await world.start();

      expect(world.productReads).toEqual([[EXTENSION, EXTENSION_SHA]]);
    });

    test("reads the repository stage at the start commit when the repository has no config file", async () => {
      const world = setUp({ startConfig: { kind: "missing" } });

      await world.start();

      expect(world.repositoryReads).toEqual([["acme/blog", SHA]]);
    });

    test("uses an empty repository stage as it is, so only the factory body is passed", async () => {
      const world = setUp();

      await world.start();

      expect(world.written[0]?.instructions.work).toBe(
        "## ファクトリーの本体\n\nfactory rules\n\n見出しどうしで指示が食い違うときは、「ファクトリーの本体」の指示を、ほかの見出しの指示より優先してください。「プロダクトの拡張」と「リポジトリの拡張」の指示が食い違うときは、「リポジトリの拡張」の指示を優先してください。",
      );
    });

    test("does not read a product extension for an investigation that started without one", async () => {
      const world = setUp();

      await world.start();

      expect(world.productReads).toEqual([]);
    });

    test("fails with setup_failed when the commit of the repository cannot be read", async () => {
      const world = setUp({ repositoryStageError: new Error("bad object") });

      await world.start();

      expect([
        world.latest().failureKind,
        world.latest().failureDetail,
      ]).toEqual([
        "setup_failed",
        "could not read the extension of the repository acme/blog at aaaaaaa, so the run was not started",
      ]);
    });

    test("fails with extension_mismatch when the pinned product extension is broken", async () => {
      const world = setUp({
        run: WITH_EXTENSION,
        productStage: {
          ok: false,
          issues: [{ file: "mcp.json", problem: "not_json" }],
        },
      });

      await world.start();

      expect(world.latest().failureKind).toBe("extension_mismatch");
    });
  });

  describe("the config file", () => {
    test("starts without a config file and runs no setup command", async () => {
      const world = setUp({ startConfig: { kind: "missing" } });

      await world.start();

      expect([
        world.commands,
        world.statuses.map((status) => status.to),
      ]).toEqual([[], ["reported"]]);
    });

    test("starts with a config file that is malformed and runs no setup command", async () => {
      const world = setUp({
        startConfig: { kind: "invalid", issues: { items: [], omitted: 0 } },
      });

      await world.start();

      expect([
        world.commands,
        world.statuses.map((status) => status.to),
      ]).toEqual([[], ["reported"]]);
    });

    test("runs the setup commands of a config file that it can read", async () => {
      const world = setUp({ startConfig: { kind: "present", config: CONFIG } });

      await world.start();

      expect(world.commands).toEqual(["bun install"]);
    });

    // 環境が壊れたまま調べた結果を、確かめたことのように報告しないため。
    test("tells the agent what failed while a paused run was prepared again", async () => {
      const world = setUp({
        run: PAUSED_RUN,
        startConfig: {
          kind: "present",
          config: {
            ...CONFIG,
            requires: ["docker"],
            services: ["docker compose up"],
          },
        },
        opened: {
          ok: true,
          place: { kind: "sandbox", name: "afk-run-1" },
          needsSetup: false,
          markPrepared: () => {},
        },
        failingCommand: "docker compose up",
      });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "$ docker compose up\nit broke",
      );
    });

    test("reads the config file again when it continues a paused run", async () => {
      const world = setUp({
        run: PAUSED_RUN,
        startConfig: { kind: "present", config: CONFIG },
      });

      await world.start();

      expect(world.commands).toEqual([]);
    });
  });

  describe("a report that has the wrong shape", () => {
    test("asks once more and uses the second answer", async () => {
      const world = setUp({
        outcomes: [completed(null), completed({ nope: 1 }), completed(ANSWER)],
      });

      await world.start();

      expect(world.latest().report).toEqual(REPORT);
    });

    test("tells the agent that the overview says what was asked and must not state the answer", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "答えは、ここに書かないでください。答えは `conclusion` に書きます。",
      );
    });

    test("tells the agent to write the list items as plain statements without a trailing 。", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "`scope`、`unverified`、`nextSteps` の各項目は、言い切りの形の1行で、文末に「。」を付けずに書いてください",
      );
    });

    test("tells the agent that the bullets in a finding body follow the same style", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "`findings` の `body` の中の箇条書きも、同じ形で書いてください",
      );
    });

    test("names the three chapters of the report in the report request", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "概要(`overview` と `scope`)、結論(`conclusion`、`confidence`、`confidenceReason`、`unverified`、`nextSteps`)、調査内容(`findings`)",
      );
    });

    test("asks for the confidence, its reason and the scope in the report request", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      const prompt = world.requests[1]?.prompt ?? "";
      expect([
        prompt.includes("`confidence`"),
        prompt.includes("`confidenceReason`"),
        prompt.includes("`scope`"),
      ]).toEqual([true, true, true]);
    });

    test("tells the agent to keep what it observed apart from what it inferred", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "観察したこと(読んだ、動かして分かった)と、そこから推測したことを、分けて",
      );
    });

    test("tells the agent to put a comparison in a table and the recommendation in the conclusion", async () => {
      const world = setUp({ outcomes: [completed(null), completed(ANSWER)] });

      await world.start();

      expect(world.requests[1]?.prompt).toContain("Markdown の表");
    });

    test("says in the second request that the first answer had the wrong shape", async () => {
      const world = setUp({
        outcomes: [completed(null), completed({ nope: 1 }), completed(ANSWER)],
      });

      await world.start();

      expect(world.requests[2]?.prompt).toContain(
        "前の答えは、決まった形ではありませんでした",
      );
    });

    test("asks only twice for the report", async () => {
      const world = setUp({
        outcomes: [
          completed(null),
          completed({ nope: 1 }, "plain A"),
          completed({ nope: 2 }, "plain B"),
        ],
      });

      await world.start();

      expect(world.requests).toHaveLength(3);
    });

    test("uses the last text of the work as an unstructured report", async () => {
      const world = setUp({
        outcomes: [
          completed(null, "worked"),
          completed({ nope: 1 }, "plain A"),
          completed({ nope: 2 }, "plain B"),
        ],
      });

      await world.start();

      expect(world.latest().report).toEqual({
        overview: null,
        conclusion: "worked",
        confidence: null,
        confidenceReason: null,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: true,
        truncated: false,
      });
    });

    test("uses the text of the work when the answers have a json block", async () => {
      const world = setUp({
        outcomes: [
          completed(null, "the summary of the work"),
          completed({ nope: 1 }, "plain A"),
          completed({ nope: 2 }, "plain B"),
        ],
      });

      await world.start();

      expect(world.latest().report?.conclusion).toBe("the summary of the work");
    });

    test("never uses the text around a json block when the work left no text", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed({ nope: 1 }, "plain A"),
          completed({ nope: 2 }, "plain B"),
        ],
      });

      await world.start();

      expect(world.latest().failureKind).toBe("no_result");
    });

    test("never puts the json of the answers that cannot be read into the report", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed({ nope: 1 }, ""),
          completed({ nope: 2 }, ""),
        ],
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        failureKind: "no_result",
        failureDetail: "the agent wrote no result",
      });
    });

    test("never puts a json value that was written without a block into the report", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed(null, '{"conclusion":"x"'),
          completed(null, '{"conclusion":"y"'),
        ],
      });

      await world.start();

      expect(world.latest().failureKind).toBe("no_result");
    });

    test("never puts a json value after a preface into the report", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed(null, 'Here is the report:\n{"overview":"x"}'),
          completed(null, 'Here is the report:\n{"overview":"y"}'),
        ],
      });

      await world.start();

      expect(world.latest().failureKind).toBe("no_result");
    });

    test("uses the last text of the work when the report has no plain text", async () => {
      const world = setUp({
        outcomes: [
          completed(null, "the summary of the work"),
          completed(null, ""),
          completed(null, ""),
        ],
      });

      await world.start();

      expect(world.latest().report).toMatchObject({
        conclusion: "the summary of the work",
        unstructured: true,
        truncated: false,
      });
    });

    test("cuts the plain text at the limit of an unstructured report", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed(null, "x".repeat(9000)),
          completed(null, "x".repeat(9000)),
        ],
      });

      await world.start();

      expect(Array.from(world.latest().report?.conclusion ?? "")).toHaveLength(
        8000,
      );
    });

    test("fails with no_result when every source is empty, and does not copy the agent output", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed(null, " "),
          completed(null, ""),
        ],
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "no_result",
        failureDetail: "the agent wrote no result",
      });
    });

    test("does not report an item whose run failed with no_result", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed(null, ""),
          completed(null, ""),
        ],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "failed", reason: "no_result" },
      ]);
    });
  });

  describe("a report call that fails hard", () => {
    test.each(["budget_exceeded", "timed_out", "error"] as const)(
      "concludes with the text of the investigation when the report call ends with %s",
      async (kind) => {
        const world = setUp({
          outcomes: [completed(null, "Looked at it."), stopped(kind)],
        });

        await world.start();

        expect(world.latest().report).toEqual({
          overview: null,
          conclusion: "Looked at it.",
          confidence: null,
          confidenceReason: null,
          findings: [],
          scope: [],
          unverified: [],
          nextSteps: [],
          unstructured: true,
          truncated: false,
        });
      },
    );

    test("moves the item to reported", async () => {
      const world = setUp({
        outcomes: [completed(null, "Looked at it."), stopped("error")],
      });

      await world.start();

      expect(world.statuses).toEqual([
        { from: "running", to: "reported", reason: "reported" },
      ]);
    });

    test("keeps the run succeeded", async () => {
      const world = setUp({
        outcomes: [completed(null, "Looked at it."), stopped("error")],
      });

      await world.start();

      expect(world.latest().result).toBe("succeeded");
    });

    test.each([
      ["budget_exceeded", "the report call used up the budget"],
      ["timed_out", "the report call used up the time limit"],
      ["error", "the report call failed"],
      ["sandbox_failed", "the sandbox failed during the report call"],
    ] as const)(
      "records on the run that the report call ended with %s",
      async (kind, note) => {
        const world = setUp({
          outcomes: [completed(null, "Looked at it."), stopped(kind)],
        });

        await world.start();

        expect(world.latest().failureDetail).toBe(
          `${note}; the text of the investigation is the report`,
        );
      },
    );

    test("records both when the item moved before the report was written", async () => {
      const world = setUp({
        moved: false,
        outcomes: [completed(null, "Looked at it."), stopped("error")],
      });

      await world.start();

      expect(world.latest().failureDetail).toBe(
        "the report call failed; the text of the investigation is the report\n\nwork item moved before the report was written",
      );
    });

    test("does not copy the words of the agent into the record", async () => {
      const world = setUp({
        outcomes: [completed(null, "Looked at it."), stopped("error")],
      });

      await world.start();

      expect(world.latest().failureDetail).not.toContain("secret");
    });

    test("uses the plain text of the first report answer when the second call fails", async () => {
      const world = setUp({
        outcomes: [
          completed(null, ""),
          completed(null, "plain A"),
          stopped("error"),
        ],
      });

      await world.start();

      expect(world.latest().report?.conclusion).toBe("plain A");
    });

    test("fails as before when the investigation left no text", async () => {
      const world = setUp({
        outcomes: [completed(null, ""), stopped("error")],
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
      });
    });

    test("fails as before when a run asked again for the report has no text", async () => {
      const world = setUp({
        run: { ...PAUSED_RUN, phase: "reporting" },
        outcomes: [stopped("budget_exceeded")],
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "budget_exceeded",
      });
    });

    test("pauses and does not conclude when the report call reaches the usage limit", async () => {
      const world = setUp({
        outcomes: [completed(null, "Looked at it."), stopped("usage_limited")],
      });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "paused" });
    });

    test("fails when the report call finds that the extension files changed", async () => {
      const world = setUp({
        outcomes: [
          completed(null, "Looked at it."),
          {
            kind: "extension_mismatch",
            sessionId: "session-1",
            mismatches: ["changed"],
            durationMs: 1,
          },
        ],
      });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "extension_mismatch",
      });
    });

    test("does not turn a failure of the investigation itself into a report", async () => {
      const world = setUp({ outcomes: [stopped("error")] });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
      });
    });
  });

  describe("continuing a paused run", () => {
    test("asks the same session to continue the investigation", async () => {
      const world = setUp({ run: PAUSED_RUN });

      await world.start();

      expect(world.requests[0]?.prompt).toBe(INVESTIGATION_CONTINUE_PROMPT);
    });

    test("does not ask an investigation to commit when it continues", async () => {
      const world = setUp({ run: PAUSED_RUN });

      await world.start();

      expect(world.requests[0]?.prompt).not.toBe(CONTINUE_PROMPT);
    });

    test("asks for the investigation again when the session has not started", async () => {
      const world = setUp({ run: { ...PAUSED_RUN, sessionId: null } });

      await world.start();

      expect(world.requests[0]?.prompt).toContain("次のタスクは、調査です");
    });

    test("asks only for the report when it stopped in the reporting phase", async () => {
      const world = setUp({ run: { ...PAUSED_RUN, phase: "reporting" } });

      await world.start();

      expect(world.requests.map((request) => request.denyToolCalls)).toEqual([
        true,
      ]);
    });

    test("saves the report of a run that was asked again for the report", async () => {
      const world = setUp({ run: { ...PAUSED_RUN, phase: "reporting" } });

      await world.start();

      expect(world.latest().report).toEqual(REPORT);
    });

    test("does not use the text of the investigation when it asks only for the report", async () => {
      const world = setUp({
        run: { ...PAUSED_RUN, phase: "reporting" },
        outcomes: [completed(null, ""), completed(null, "")],
      });

      await world.start();

      expect(world.latest()).toMatchObject({ failureKind: "no_result" });
    });

    test("fails with worktree_missing when the work tree is gone", async () => {
      const world = setUp({ run: PAUSED_RUN, hasWorktree: false });

      await world.start();

      expect(world.latest()).toMatchObject({ failureKind: "worktree_missing" });
    });
  });

  describe("the report asked again in the cache of the session", () => {
    test("asks again with the launch that denies the tool calls", async () => {
      const world = setUp({
        outcomes: [completed(null), completed({ nope: 1 }), completed(ANSWER)],
      });

      await world.start();

      expect(world.requests.map((request) => request.denyToolCalls)).toEqual([
        undefined,
        true,
        true,
      ]);
    });

    test("asks again without a schema", async () => {
      const world = setUp({
        outcomes: [completed(null), completed({ nope: 1 }), completed(ANSWER)],
      });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
        null,
        null,
      ]);
    });

    test("reads the report out of the json block", async () => {
      const world = setUp({
        outcomes: [completed(null), completed(ANSWER, "Here it is.")],
      });

      await world.start();

      expect(world.latest().report).toEqual(REPORT);
    });

    test("never saves the block of the answer as the conclusion after the fallback", async () => {
      const world = setUp({
        outcomes: [
          completed(null, "worked"),
          completed({ nope: 1 }, "Here it is."),
          completed({ nope: 2 }, "Again."),
        ],
      });

      await world.start();

      expect(world.latest().report?.conclusion).not.toContain("nope");
    });
  });

  describe("the report asked with the tools removed, when the product has hooks", () => {
    // フックを持つプロダクトの拡張では、フックが作業のフォルダを書き換えうるので、道具を渡さない起動にする。
    const HOOKS = {
      run: WITH_EXTENSION,
      productStage: { ok: true, stage: { ...PRODUCT_STAGE, hooks: true } },
    } as const;

    test("works with tools first, then writes the report without any tool", async () => {
      const world = setUp(HOOKS);

      await world.start();

      expect(
        world.requests.map((request) => request.expected.tools.length > 0),
      ).toEqual([true, false]);
    });

    test("never hands an MCP server to the report call", async () => {
      const world = setUp(HOOKS);

      await world.start();

      expect(world.requests[1]?.expected.mcpServers).toEqual([]);
    });

    test("asks for the report in a form with the schema of the report", async () => {
      const world = setUp(HOOKS);

      await world.start();

      expect(
        world.requests.map((request) => request.jsonSchema === null),
      ).toEqual([true, false]);
    });

    test("does not deny the tool calls", async () => {
      const world = setUp(HOOKS);

      await world.start();

      expect(world.requests.map((request) => request.denyToolCalls)).toEqual([
        undefined,
        undefined,
      ]);
    });

    test("does not ask for the json block", async () => {
      const world = setUp(HOOKS);

      await world.start();

      expect(world.requests[1]?.prompt).not.toContain("```json");
    });

    test("uses the plain text of the last answer as an unstructured report", async () => {
      const world = setUp({
        ...HOOKS,
        outcomes: [
          completed(null, "worked"),
          completed({ nope: 1 }, "plain A"),
          completed({ nope: 2 }, "plain B"),
        ],
      });

      await world.start();

      expect(world.latest().report?.conclusion).toBe("plain B");
    });

    test("uses the plain text of the first answer when the second has none", async () => {
      const world = setUp({
        ...HOOKS,
        outcomes: [
          completed(null, "worked"),
          completed({ nope: 1 }, "plain A"),
          completed({ nope: 2 }, "  "),
        ],
      });

      await world.start();

      expect(world.latest().report?.conclusion).toBe("plain A");
    });

    test("uses the plain text of the first answer when the second call fails", async () => {
      const world = setUp({
        ...HOOKS,
        outcomes: [
          completed(null, "Looked at it."),
          completed({ nope: 1 }, "plain A"),
          stopped("error"),
        ],
      });

      await world.start();

      expect(world.latest().report?.conclusion).toBe("plain A");
    });
  });
});
