import { describe, expect, test } from "bun:test";

import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import type { SetupPrText } from "@/server/application/ports/pr-text";
import type {
  RepoConfig,
  RepoConfigRead,
} from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { createQueryBackoff } from "@/server/application/query-backoff";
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
import { declaredPhases } from "@/server/application/run-work-item-pattern.test-support";
import { CONTINUE_PROMPT } from "@/server/application/run-work-item-prompts";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import type { CiSettings } from "@/server/domain/ci-exposure";
import type { TreeChange } from "@/server/domain/ci-files";
import { ciSection } from "@/server/domain/ci-section";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import type { StageExtensions } from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { PrTextLeakFinding } from "@/server/domain/leak-findings";
import type { FailureKind } from "@/server/domain/run";
import { setupPrNotice } from "@/server/domain/setup-pr";
import type { WorkItem } from "@/server/domain/work-item";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const SHA = "a".repeat(40);
const HEAD = "b".repeat(40);
const TRAILER = COMMIT_TRAILER;
const NONCE = "0190-nonce";
const CONFIG_PATH = ".afktory/config.json";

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
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
  commitSignature: TRAILER,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Set up the repository",
  kind: "setup",
  description: "Use bun, not npm.",
  productId: "product-1",
  repository: "acme/blog",
  status: "running",
  createdAt: NOW,
  updatedAt: NOW,
  position: 1,
  effectiveProductId: "product-1",
};

// エージェントが書いて、コミットした設定。
const AGENT_CONFIG: RepoConfig = {
  requires: ["confinement"],
  setup: ["bun install --frozen-lockfile"],
  checks: [
    { name: "agent-lint", run: "bun lint" },
    { name: "agent-test", run: "bun test" },
  ],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

// Docker を使う初期設定で、エージェントが書いた設定。
const UP = "docker compose up -d --wait";
// `CLAUDE.md` を足さず、Docker も使わない初期設定の PR。
const PLAIN = { addedClaudeMd: false, usesDocker: false };

const DOCKER_CONFIG: RepoConfig = {
  ...AGENT_CONFIG,
  requires: ["docker", "confinement"],
  services: [UP],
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

// 初期設定のタスクにだけ渡す本体。本体の初期設定の skill を持ち、その名前を予約する。
const SETUP_FACTORY_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  skills: [{ name: "initial-setup", source: "/bundled/initial-setup" }],
  reserved: ["initial-setup"],
};

const SIGNED_COMMIT = {
  sha: HEAD,
  message: `chore: add config\n\n${TRAILER}`,
};

// エージェントが形に沿って返した、PR の文。
const PR_OUTPUT: SetupPrText = {
  title: "chore: add the factory config",
  body: "## 何を変えたか\n\n設定を足した",
  reviewPoints: ["e2e の検証を入れるか"],
  excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
};

type CommandResult = Awaited<ReturnType<CommandRunner["run"]>>;
type Commits = Awaited<ReturnType<GitWorkspace["commitsBetween"]>>;

const PASSED: CommandResult = { ok: true, output: "" };

function change(
  status: TreeChange["status"],
  path: string,
  newMode = "100644",
): TreeChange {
  return {
    status,
    path,
    oldMode: status === "A" ? "000000" : "100644",
    newMode: status === "D" ? "000000" : newMode,
  };
}

const CONFIG_CHANGE = change("A", CONFIG_PATH);

function completed(
  structuredOutput: unknown = PR_OUTPUT,
  resultText = "Wrote the config.",
): AgentOutcome {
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

// 呼ぶたびに、次の値を返す。尽きたら最後の値を返し続ける。
function sequence<T>(values: readonly T[], fallback: T): () => T {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? fallback;
    index += 1;
    return value;
  };
}

// 初期設定の実行が使う囲い。
const CONFINED = {
  kind: "confined",
  paths: {
    worktree: "/w",
    clone: "/c",
    home: "/h",
    outputs: "/data/out",
    runFolders: [],
  },
} as const;

type Options = {
  run?: Run;
  /** 囲いを開いた結果。省くと、開ける。 */
  confined?: Awaited<ReturnType<RunWorkItemDeps["openConfinement"]>>;
  /** Docker を使う初期設定か。真なら、VM が開く。 */
  docker?: boolean;
  /** 確かめるたびの、HEAD で読む設定のファイルの文面。省くと、いつもエージェントの設定を指す文面。text が undefined なら、ない。 */
  heads?: readonly { text: string | undefined }[];
  /** 文面ごとの、設定の読み方。 */
  reads?: Readonly<Record<string, RepoConfigRead>>;
  /** 確かめるたびの、着手から HEAD までの変更。省くと、設定のファイルの追加だけ。 */
  changes?: readonly (readonly TreeChange[])[];
  /** 着手のコミットで追跡しているパス。 */
  paths?: readonly string[];
  commandResults?: Readonly<Record<string, readonly CommandResult[]>>;
  /** 確かめるたびの、作業ツリーがきれいか。省くと、いつもきれい。 */
  clean?: readonly boolean[];
  /** 作業ツリーに残ったパス。省くと、読めない。 */
  changedPaths?: readonly string[];
  commits?: readonly Commits[];
  /** エージェントの結果。順に返し、尽きたら最後を返す。 */
  outcomes?: readonly AgentOutcome[];
  /** 設定のファイルを、PR の文の形として読んだ結果。 */
  prText?: SetupPrText | undefined;
  /** 着手のコミットの設定のファイルの文面。省くと、ない。 */
  startConfig?: string;
  /** リポジトリの拡張に上書きする値。 */
  repositoryStage?: Partial<StageExtensions>;
  /** プロダクトの拡張に上書きする値。渡すと、プロダクトに拡張リポジトリを結んでいた実行にする。 */
  productStage?: Partial<StageExtensions>;
  /** HEAD の `CLAUDE.md` の中身。省くと、決まりを守る短い文。null なら、読めない。 */
  claudeMd?: string | null;
  /** git が `CLAUDE.md` を無視するか。 */
  ignored?: boolean;
  prTemplate?: string;
  /** GitHub の CI の設定の読み取りの答え。省くと、Actions が無効。 */
  ci?: GithubAnswer<CiSettings>;
  /** ファクトリーの設定。省くと、`DEFAULT_FACTORY_SETTINGS`。 */
  settings?: FactorySettings;
  /** PR の文の走査の結果。省くと、見つからない。 */
  textScan?: (input: LeakTextInput) => LeakScanResult<PrTextLeakFinding>;
};

// 偽の ports で初期設定の流れを組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const updates: RunChanges[] = [];
  const events: string[] = [];
  // 囲いを開くたびの、専用のホームの扱い。
  const homeModes: string[] = [];
  const requests: AgentRequest[] = [];
  // PR の本文の主張の判定の起動。ほかの起動と数えない。
  const claimRequests: AgentRequest[] = [];
  const commands: string[] = [];
  const places: string[] = [];
  const item = { ...ITEM, docker: options.docker ?? false };
  const created: { title: string; body: string; base: string }[] = [];
  const pushes: string[] = [];
  const statuses: string[] = [];
  const failures: { reason: string; run: RunChanges | undefined }[] = [];
  const readPaths: string[] = [];
  const ciReads: string[] = [];
  const ignoreChecks: boolean[] = [];
  const diffRepositories: string[] = [];
  const mergeBaseCalls: string[] = [];
  const nextHead = sequence(options.heads ?? [], { text: "agent" });
  const run =
    options.run ??
    (options.productStage === undefined
      ? RUN
      : {
          ...RUN,
          extensionRepository: "acme/blog-kit",
          extensionSha: "e".repeat(40),
        });
  const commandResults = new Map(
    Object.entries(options.commandResults ?? {}).map(([command, results]) => [
      command,
      sequence(results, PASSED),
    ]),
  );
  const nextChanges = sequence(options.changes ?? [], [CONFIG_CHANGE]);
  const nextClean = sequence(options.clean ?? [], true);
  const nextOutcome = sequence(options.outcomes ?? [], completed());
  // `commitsBetween` が呼ばれるたびに、次の並びを返す。尽きたら最後の並びを返し続ける。
  const commitStates: readonly Commits[] = options.commits ?? [];
  let commitCalls = 0;
  const commitsNow = (): Commits =>
    commitStates[Math.min(commitCalls, commitStates.length - 1)] ?? [
      SIGNED_COMMIT,
    ];
  const reads: Readonly<Record<string, RepoConfigRead>> = options.reads ?? {};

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
        updates.push(changes);
        return true;
      },
      lastPushedSha: () => null,
      listConflictResolutions: () => [],
      listPullRequestCreations: () => [],
      listRevisionPushes: () => [],
      prBodies: () => [],
      prBodyHead: () => null,
      listByWorkItem: () => [],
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
    mergedAudits: { findAuditedMergeCommit: () => undefined },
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
      finish: () => true,
      parkForInput: () => false,
      findById: (id) => (id === ITEM.id ? item : undefined),
      setStatus: (_id, _from, to, status) => {
        statuses.push(to);
        failures.push({ reason: String(status.reason), run: status.run });
        if (status.run !== undefined) updates.push(status.run);
        return true;
      },
    },
    settings: { get: () => options.settings ?? DEFAULT_FACTORY_SETTINGS },
    git: {
      sync: async (fullName) =>
        fullName === "acme/blog-kit"
          ? { ok: true, defaultBranch: "main", sha: "e".repeat(40) }
          : { ok: true, defaultBranch: "trunk", sha: SHA },
      branchTaken: async () => false,
      readFile: async (_fullName, sha, path) => {
        readPaths.push(`${sha} ${path}`);
        if (path === CONFIG_PATH && sha === HEAD) return nextHead().text;
        if (path === CONFIG_PATH && sha === SHA) return options.startConfig;
        if (path === "CLAUDE.md" && sha === HEAD) {
          return options.claudeMd === null
            ? undefined
            : (options.claudeMd ?? "# blog\n\n- `bun test` で確かめる\n");
        }
        return options.prTemplate;
      },
      listFiles: async () => [],
      listPaths: async () => options.paths ?? [],
      exportDirectory: async () => {},
      createWorktree: async () => {
        events.push("createWorktree");
        return true;
      },
      hasWorktree: async () => true,
      removeWorktree: async () => {},
      currentBranch: async () => RUN.branch,
      commitsBetween: async () => {
        const commits = commitsNow();
        commitCalls += 1;
        return commits;
      },
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      // ブランチの先頭は、次に読むコミットの並びの最後。
      branchHead: async () => commitsNow().at(-1)?.sha,
      isClean: async () => nextClean(),
      changesSince: async (fullName) => {
        diffRepositories.push(fullName);
        return nextChanges();
      },
      writePatch: async () => {},
      treeDiff: async () => [],
      fullContextDiff: async () => "",
      textDiff: async () => "",
      writeTextDiff: async () => "",
      listSymlinks: async () => [],
      readBlob: async () => ({ kind: "text", text: "" }),
      readTreeFile: async () => ({ kind: "absent" }),
      blobSizes: async () => new Map(),
      mergeForResolution: async () => ({
        kind: "clean",
        mergeCommit: "0".repeat(40),
      }),
      conflictMarkerPaths: async () => [],
      nameUses: async () => [],
      firstParent: async () => null,
      sealMerge: async () => "0".repeat(40),
      readIdentity: async () => ({ name: "A", email: "a@example.com" }),
      readCommitObject: async () => "",
      supportsMergeResolution: async () => true,
      changedPaths: async () => options.changedPaths,
      isAncestor: async () => false,
      mergeBase: async (_fullName, first) => {
        mergeBaseCalls.push(first);
        return undefined;
      },
      fetchPullRequestHead: async () => ({ ok: false, detail: "unused" }),
      restoreWorktree: async () => {},
      isIgnored: async (_path, _relativePath, ignoringIndex) => {
        ignoreChecks.push(ignoringIndex === true);
        return options.ignored ?? false;
      },
    },
    openConfinement: async (_run, mode) => {
      homeModes.push(mode);
      return options.confined ?? { ok: true, place: CONFINED };
    },
    openSandbox: async ({ mode }) => {
      events.push(`open ${mode}`);
      return {
        ok: true,
        place: { kind: "sandbox", name: "afk-run-1" },
        needsSetup: mode === "new",
        markPrepared: () => events.push("prepared"),
      };
    },
    commands: {
      run: async (_cwd, command, _timeoutMs, _signal, { place }) => {
        places.push(place.kind);
        events.push(`command ${command}`);
        commands.push(command);
        return commandResults.get(command)?.() ?? PASSED;
      },
    },
    agentVersion: { read: async () => null },
    agent: {
      run: async (request) => {
        // PR の本文の主張の判定は、ほかの起動の答えの並びを使わず、`requests` にも数えない。主張は1つも挙げない。
        if (request.launchLabel === "claim_checking") {
          claimRequests.push(request);
          return {
            ...completed(undefined, ""),
            totalCostUsd: 0,
            durationMs: 0,
          };
        }
        events.push("agent");
        requests.push(request);
        const outcome = nextOutcome();
        if (outcome.sessionId !== null)
          request.onInit({
            sessionId: outcome.sessionId,
            claudeCodeVersion: null,
            model: null,
          });
        return outcome;
      },
    },
    pullRequests: {
      addLabel: async () => ({ ok: true, detail: "" }),
      commentWithFiles: async () => ({ ok: true, detail: "" }),
      push: async (input) => {
        pushes.push(input.sha);
        return { ok: true, detail: "" };
      },
      create: async (input) => {
        created.push(input);
        return {
          ok: true,
          number: 7,
          url: "https://github.com/acme/blog/pull/7",
          reused: false,
        };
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
      scan: async () => ({ kind: "clean" }),
      scanText: async (input) => options.textScan?.(input) ?? { kind: "clean" },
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
      read: async (fullName) => {
        ciReads.push(fullName);
        return options.ci ?? { ok: true, value: { actionsEnabled: false } };
      },
    },
    extensions: {
      write: async (runDir, merged) => ({
        dir: `${runDir}/ext`,
        expected: {
          tools: ["Bash", "Edit"],
          disallowedTools: [],
          mcpServers: [],
          pluginName: "afk",
          skills: [],
          agents: [],
          permissionMode: "bypassPermissions",
        },
        record: merged.record,
        findChange: async () => undefined,
      }),
    },
    status: { recordRateLimit: () => {} },
    clock: { now: () => NOW },
    cleanups: { schedule: () => {}, take: () => undefined },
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
    logError: () => {},
    log: () => {},
    auditProposals: { known: () => [], numbers: () => new Set<number>() },
    makeDefectItems: () => ({ items: [], left: 0 }),
    addProposalItems: () => {},
    onItemsAdded: () => {},
    readProductStage: async () => ({
      ok: true,
      stage: {
        ...FACTORY_STAGE,
        stage: "product",
        sha: "e".repeat(40),
        instructions: [],
        ...options.productStage,
      },
    }),
    readRepositoryStage: async () => ({
      ...FACTORY_STAGE,
      stage: "repository",
      sha: SHA,
      instructions: [],
      ...options.repositoryStage,
    }),
    factoryStage: FACTORY_STAGE,
    factorySetupStage: SETUP_FACTORY_STAGE,
    factoryMcpServers: () => ({
      "afk-github": { url: "http://127.0.0.1/agent-mcp" },
    }),
    factoryPrTemplate: "factory template",
    parseRepoConfig: (text) => {
      if (text === "agent") return { kind: "present", config: AGENT_CONFIG };
      if (text !== undefined && reads[text] !== undefined) return reads[text];
      return { kind: "missing" };
    },
    prText: {
      jsonSchema: '{"type":"object"}',
      parse: () => undefined,
      parseText: () => undefined,
    },
    // 初期設定のタスクは、修正の実行ではないので、答えを書かせない。
    entryReplies: {
      jsonSchema: '{"type":"object"}',
      prBodyJsonSchema: '{"type":"object"}',
      parse: () => undefined,
      parsePrBody: () => undefined,
      parseResolvedFindings: () => [],
    },
    findingAnswers: { jsonSchema: "{}", parse: () => undefined },
    unseenScreens: { jsonSchema: "{}", parse: () => undefined },
    // PR の本文の主張の判定は、主張を1つも挙げない。
    claimJudge: { jsonSchema: "{}", parse: () => [] },
    setupPrText: {
      jsonSchema: '{"type":"setup"}',
      parse: () =>
        Object.hasOwn(options, "prText") ? options.prText : PR_OUTPUT,
      parseText: () =>
        Object.hasOwn(options, "prText") ? options.prText : PR_OUTPUT,
    },
    // 初期設定のタスクは、調査の報告を使わない。
    requirementsFormat: {
      jsonSchema: "{}",
      parse: () => ({ kind: "invalid" }),
    },
    designFormat: { jsonSchema: "{}", parse: () => ({ kind: "invalid" }) },
    investigationReport: {
      jsonSchema: '{"type":"object"}',
      parse: () => undefined,
    },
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
    homeModes,
    requests,
    claimRequests,
    commands,
    places,
    created,
    pushes,
    statuses,
    failures,
    readPaths,
    ciReads,
    ignoreChecks,
    diffRepositories,
    mergeBaseCalls,
    latest: (): RunChanges =>
      updates.reduce<RunChanges>(
        (all, changes) => ({ ...all, ...changes }),
        {},
      ),
  };
}

// 検証が通らずに、失敗にした実行の、失敗の種類と詳細。
async function failure(
  options: Options,
): Promise<{ kind: FailureKind | undefined; detail: string | undefined }> {
  const world = setUp(options);
  await world.start();
  const run = world.latest();
  return {
    kind: run.failureKind ?? undefined,
    detail: run.failureDetail ?? undefined,
  };
}

describe("a setup item", () => {
  describe("the extensions", () => {
    test("records the bundled setup skill as passed from the factory stage", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().extensions).toContain(
        '{"kind":"skill","name":"initial-setup","stage":"factory","sha":null}',
      );
    });

    test("fails the run when the repository has a skill of the reserved name", async () => {
      const result = await failure({
        repositoryStage: {
          skills: [
            { name: "initial-setup", source: ".claude/skills/initial-setup" },
          ],
        },
      });

      expect(result).toEqual({
        kind: "extension_mismatch",
        detail:
          "the repository uses names reserved by the factory: initial-setup. The factory ships these itself and a repository cannot replace them: rename or remove them in the repository",
      });
    });

    test("fails the run when the product extension has a skill of the reserved name", async () => {
      const result = await failure({
        productStage: {
          skills: [{ name: "initial-setup", source: "skills/initial-setup" }],
        },
      });

      expect(result).toEqual({
        kind: "extension_mismatch",
        detail:
          "the product extension uses names reserved by the factory: initial-setup. The factory ships these itself and a product extension cannot replace them: rename or remove them in the extension repository",
      });
    });

    test("fails the run when the product extension has a skill of the reserved name in another case", async () => {
      const result = await failure({
        productStage: {
          skills: [{ name: "Initial-Setup", source: "skills/Initial-Setup" }],
        },
      });

      expect(result?.kind).toBe("extension_mismatch");
    });

    test("does not ask the agent when the repository has a skill of the reserved name", async () => {
      const world = setUp({
        repositoryStage: {
          skills: [
            { name: "initial-setup", source: ".claude/skills/initial-setup" },
          ],
        },
      });

      await world.start();

      expect(world.requests).toEqual([]);
    });
  });

  describe("the preparation", () => {
    test("fails the run when the config file is already in the start commit", async () => {
      const result = await failure({ startConfig: "{}" });

      expect(result).toEqual({
        kind: "config_exists",
        detail:
          ".afktory/config.json is already in the commit the run started from",
      });
    });

    test("does not ask the agent when the config file is already there", async () => {
      const world = setUp({ startConfig: "{}" });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("does not create a worktree when the config file is already there", async () => {
      const world = setUp({ startConfig: "{}" });

      await world.start();

      expect(world.events).toEqual([]);
    });

    test("marks the item as failed, not as paused, when the config file is already there", async () => {
      const world = setUp({ startConfig: "{}" });

      await world.start();

      expect(world.statuses).toEqual(["failed"]);
    });

    test("runs no command before the agent works", async () => {
      const world = setUp();

      await world.start();

      expect(world.events.slice(0, 3)).toEqual([
        "createWorktree",
        "agent",
        "command bun install --frozen-lockfile",
      ]);
    });

    test("asks the agent with the prompt of the setup item", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        `<work-item-description-${NONCE}>\nUse bun, not npm.\n</work-item-description-${NONCE}>`,
      );
    });

    test("tells the agent to write the config file", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "`.afktory/config.json` を書き",
      );
    });

    test("does not look for a pull request base when it continues, even for a run that records a tip of the default branch", async () => {
      const world = setUp({
        run: {
          ...RUN,
          startSha: SHA,
          defaultBranch: "trunk",
          phase: "implementing",
          sessionId: "session-0",
          extensions: "[]",
          originRunId: "run-0",
          baseSha: "c".repeat(40),
          targetSha: "d".repeat(40),
        },
      });

      await world.start();

      expect(world.mergeBaseCalls).toEqual([]);
    });

    test("continues the session of a paused run with the continue prompt", async () => {
      const world = setUp({
        run: {
          ...RUN,
          startSha: SHA,
          defaultBranch: "trunk",
          phase: "implementing",
          sessionId: "session-0",
          extensions: "[]",
        },
      });

      await world.start();

      expect(world.requests[0]?.prompt).toBe(CONTINUE_PROMPT);
    });
  });

  describe("the phases", () => {
    test("writes the phases that the setup pattern declares", async () => {
      const world = setUp();

      await world.start();

      expect(world.updates.flatMap((changes) => changes.phase ?? [])).toEqual([
        ...declaredPhases("setup", ["fixing"]),
      ]);
    });
  });

  describe("the verification", () => {
    test("reads the config file from the commit the agent made", async () => {
      const world = setUp();

      await world.start();

      expect(world.readPaths).toContain(`${HEAD} ${CONFIG_PATH}`);
    });

    test("runs the setup commands of the config and then its checks", async () => {
      const world = setUp();

      await world.start();

      expect(world.commands).toEqual([
        "bun install --frozen-lockfile",
        "bun lint",
        "bun test",
      ]);
    });

    test("records implementing for the work and publishing for the setup pull request text", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.launchLabel)).toEqual([
        "implementing",
        "publishing",
      ]);
    });

    test("runs the work on the base model and the pull request text on the text model", async () => {
      const world = setUp({
        settings: {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          textModel: "fable",
        },
      });

      await world.start();

      expect(world.requests.map((request) => request.model)).toEqual([
        "opus",
        "fable",
      ]);
    });

    test("puts the item in review", async () => {
      const world = setUp();

      await world.start();

      expect(world.statuses).toEqual(["in_review"]);
    });

    test("opens a pull request into the default branch", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.base).toBe("trunk");
    });

    test("fails the run when the agent made no commits", async () => {
      const result = await failure({ commits: [[]] });

      expect(result.kind).toBe("no_commits");
    });

    describe("a config file that cannot be read", () => {
      test("asks the agent to fix a config file that is not in the commit", async () => {
        const world = setUp({ heads: [{ text: undefined }] });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          `${CONFIG_PATH} is not in the commit`,
        );
      });

      test("runs no command for a config file that is not in the commit", async () => {
        const world = setUp({ heads: [{ text: undefined }] });

        await world.start();

        expect(world.commands).toEqual([]);
      });

      test("fails with checks_failed when the agent does not fix it", async () => {
        const result = await failure({ heads: [{ text: undefined }] });

        expect(result.kind).toBe("checks_failed");
      });

      test("puts the places of a malformed config in the detail", async () => {
        const result = await failure({
          heads: [{ text: "bad" }],
          reads: {
            bad: {
              kind: "invalid",
              issues: {
                items: [
                  { kind: "shape", path: "checks", problem: "empty" },
                  { kind: "shape", path: "", problem: "invalid" },
                ],
                omitted: 3,
              },
            },
          },
        });

        expect(result.detail).toBe(
          `${CONFIG_PATH} is not valid: checks: empty; (root): invalid; and 3 more`,
        );
      });

      test("says that the file is not JSON", async () => {
        const result = await failure({
          heads: [{ text: "bad" }],
          reads: {
            bad: {
              kind: "invalid",
              issues: { items: [{ kind: "json" }], omitted: 0 },
            },
          },
        });

        expect(result.detail).toBe(`${CONFIG_PATH} is not valid: not JSON`);
      });

      test("opens the pull request when the agent fixes the config", async () => {
        const world = setUp({
          heads: [{ text: undefined }, { text: "agent" }],
        });

        await world.start();

        expect(world.statuses).toEqual(["in_review"]);
      });
    });

    describe("the files that the agent changed", () => {
      test("accepts the config file and CLAUDE.md together", async () => {
        const world = setUp({
          changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
        });

        await world.start();

        expect(world.statuses).toEqual(["in_review"]);
      });

      test("reads the changes from the clone of the repository, not from the worktree", async () => {
        const world = setUp({
          changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
        });

        await world.start();

        expect(new Set(world.diffRepositories)).toEqual(new Set(["acme/blog"]));
      });

      test("fails when the agent changed another file", async () => {
        const result = await failure({
          changes: [[CONFIG_CHANGE, change("M", ".gitignore")]],
        });

        expect(result.detail).toBe(
          "the setup item may change only .afktory/config.json and CLAUDE.md, as regular files, but it changed 1 other file(s)",
        );
      });

      test("does not write the changed path in the detail of the failure", async () => {
        const result = await failure({
          changes: [[CONFIG_CHANGE, change("M", "UNIQUE-PATH")]],
        });

        expect(result.detail).not.toContain("UNIQUE-PATH");
      });

      test("fences the paths in the request to fix them", async () => {
        const world = setUp({
          changes: [[CONFIG_CHANGE, change("M", ".gitignore")]],
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          `<changed-paths-${NONCE}>\n.gitignore\n</changed-paths-${NONCE}>`,
        );
      });

      test("does not write the changed path outside the tag", async () => {
        const world = setUp({
          changes: [[CONFIG_CHANGE, change("M", "UNIQUE-PATH")]],
        });

        await world.start();

        expect(world.requests[1]?.prompt.split("UNIQUE-PATH").length).toBe(2);
      });

      test("fails when CLAUDE.md is a symbolic link", async () => {
        const result = await failure({
          changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md", "120000")]],
        });

        expect(result.detail).toContain("but it changed 1 other file(s)");
      });

      test("accepts the removal of a file in the allowed paths", async () => {
        const world = setUp({
          changes: [[CONFIG_CHANGE, change("D", "CLAUDE.md")]],
        });

        await world.start();

        expect(world.statuses).toEqual(["in_review"]);
      });

      test("fails when CLAUDE.md is added to a repository that has AGENTS.md", async () => {
        const result = await failure({
          paths: ["README.md", "AGENTS.md"],
          changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
        });

        expect(result.detail).toBe(
          "CLAUDE.md must not be changed because the repository already has an instruction file",
        );
      });

      test("fences the path of the instruction file in the request to fix it", async () => {
        const world = setUp({
          paths: ["agents.md"],
          changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          `<instruction-file-${NONCE}>\nagents.md\n</instruction-file-${NONCE}>`,
        );
      });

      test("tells the paths of two problems in tags of their own", async () => {
        const world = setUp({
          paths: ["agents.md"],
          changes: [
            [CONFIG_CHANGE, change("A", "CLAUDE.md"), change("M", "a.ts")],
          ],
          clean: [true, false, true, false, true, false],
          changedPaths: ["dist/out.js"],
        });

        await world.start();

        expect(world.requests[1]?.prompt).toEndWith(
          `<changed-paths-${NONCE}>\na.ts\n</changed-paths-${NONCE}>\n\n<instruction-file-${NONCE}>\nagents.md\n</instruction-file-${NONCE}>\n\n<left-paths-${NONCE}>\ndist/out.js\n</left-paths-${NONCE}>`,
        );
      });

      test("accepts a repository that has AGENTS.md when CLAUDE.md is not changed", async () => {
        const world = setUp({ paths: ["AGENTS.md"] });

        await world.start();

        expect(world.statuses).toEqual(["in_review"]);
      });
    });

    describe("the commands of the config", () => {
      test("asks the agent to fix a check that verifies nothing", async () => {
        const world = setUp({
          heads: [{ text: "noop" }],
          reads: {
            noop: {
              kind: "present",
              config: {
                ...AGENT_CONFIG,
                checks: [{ name: "status", run: "git status" }],
              },
            },
          },
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          `<check-output-${NONCE}>\ngit status\n</check-output-${NONCE}>`,
        );
      });

      test("refuses a file for services when the item did not choose Docker", async () => {
        const result = await failure({
          changes: [[CONFIG_CHANGE, change("A", ".afktory/compose.yaml")]],
        });

        expect([result.kind, result.detail]).toEqual([
          "checks_failed",
          expect.stringContaining("but it changed 1 other file(s)"),
        ]);
      });

      test("refuses a config that asks for Docker when the item did not", async () => {
        const result = await failure({
          heads: [{ text: "docker" }],
          reads: { docker: { kind: "present", config: DOCKER_CONFIG } },
        });

        expect([result.kind, result.detail]).toEqual([
          "checks_failed",
          expect.stringContaining(
            'must have exactly "requires": ["confinement"]',
          ),
        ]);
      });

      describe("a config that does not ask for the confinement", () => {
        const { requires: _requires, ...open } = AGENT_CONFIG;
        const OPEN: Options = {
          heads: [{ text: "open" }],
          reads: { open: { kind: "present", config: open } },
        };

        test("fails when the agent does not fix it", async () => {
          const result = await failure(OPEN);

          expect([result.kind, result.detail]).toEqual([
            "checks_failed",
            expect.stringContaining(
              'must have exactly "requires": ["confinement"]',
            ),
          ]);
        });

        test("runs none of its commands", async () => {
          const world = setUp(OPEN);

          await world.start();

          expect(world.commands).toEqual([]);
        });

        test("goes on after the agent adds the confinement", async () => {
          const world = setUp({
            ...OPEN,
            heads: [{ text: "open" }, { text: "agent" }],
          });

          await world.start();

          expect(world.requests[1]?.prompt).toContain(
            'must have exactly "requires": ["confinement"]',
          );
          expect(world.statuses).toEqual(["in_review"]);
        });
      });

      test("fails with checks_failed for a check that verifies nothing", async () => {
        const result = await failure({
          heads: [{ text: "noop" }],
          reads: {
            noop: {
              kind: "present",
              config: {
                ...AGENT_CONFIG,
                checks: [{ name: "echo", run: "echo ok" }],
              },
            },
          },
        });

        expect(result.detail).toContain("a check verifies nothing");
      });

      test("skips the checks when a setup command fails", async () => {
        const world = setUp({
          commandResults: {
            "bun install --frozen-lockfile": [{ ok: false, output: "no lock" }],
          },
        });

        await world.start();

        expect(world.commands).not.toContain("bun lint");
      });

      test("puts the failing setup command and its output in the detail", async () => {
        const result = await failure({
          commandResults: {
            "bun install --frozen-lockfile": [{ ok: false, output: "no lock" }],
          },
        });

        expect(result.detail).toStartWith(
          "a setup command failed:\n$ bun install --frozen-lockfile\nno lock\n\n",
        );
      });

      test.each([["bun install --frozen-lockfile"], ["bun test"]])(
        "fails without dropping the confinement when %s cannot pass in it, and says where it ran",
        async (command) => {
          const world = setUp({
            commandResults: {
              [command]: [{ ok: false, output: "Operation not permitted" }],
            },
          });

          await world.start();

          expect(new Set(world.places)).toEqual(new Set(["confined"]));
          expect(world.latest()).toMatchObject({
            failureKind: "checks_failed",
            failureDetail: expect.stringMatching(
              /Operation not permitted\n\nRan in the confinement [^\n]+ write \.afktory\/config\.json by hand\.$/,
            ),
          });
        },
      );

      test("tells the agent to keep the confinement and the command that cannot pass in it", async () => {
        const world = setUp({
          commandResults: { "bun test": [{ ok: false, output: "boom" }] },
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          'keep "confinement" and the command in .afktory/config.json',
        );
      });

      test("tells the agent to take a check that needs a login or Docker out of the config", async () => {
        const world = setUp({
          commandResults: { "bun test": [{ ok: false, output: "boom" }] },
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          "A check that needs a login, Docker or an external service does not belong in the config",
        );
      });

      // 画面は、見出しだけの詳細を「検証は何も出力しませんでした。」と出す(`failureOutput`)。
      test.each([[""], [" \n"]])(
        "leaves only the header in the detail when a check fails with the output %j",
        async (output) => {
          const world = setUp({
            commandResults: { "bun test": [{ ok: false, output }] },
          });

          await world.start();

          expect(world.latest().failureDetail?.trimEnd()).toBe(
            "check agent-test failed:",
          );
          expect(world.latest().placeKind).toBe("confined");
          expect(world.requests[1]?.prompt).toContain(
            "The command ran in the confinement, ",
          );
        },
      );

      test("says only once where the commands ran when two checks fail", async () => {
        const config: RepoConfig = {
          ...AGENT_CONFIG,
          checks: [
            { name: "format", run: "bun fmt --check", kind: "format" },
            { name: "test", run: "bun test" },
          ],
        };
        const result = await failure({
          heads: [{ text: "own" }],
          reads: { own: { kind: "present", config } },
          commandResults: {
            "bun fmt --check": [{ ok: false, output: "unformatted" }],
            "bun test": [{ ok: false, output: "boom" }],
          },
        });

        expect(result.detail?.split("Ran in the confinement")).toHaveLength(2);
      });

      // 見出しだけの詳細にならないので、画面は「検証は何も出力しませんでした。」と出さない。
      test.each([
        ["unformatted", ""],
        ["", ""],
        ["", "boom"],
      ])(
        "says where the commands ran when two checks fail with the outputs %j and %j",
        async (format, test) => {
          const result = await failure({
            heads: [{ text: "own" }],
            reads: {
              own: {
                kind: "present",
                config: {
                  ...AGENT_CONFIG,
                  checks: [
                    { name: "format", run: "bun fmt --check", kind: "format" },
                    { name: "test", run: "bun test" },
                  ],
                },
              },
            },
            commandResults: {
              "bun fmt --check": [{ ok: false, output: format }],
              "bun test": [{ ok: false, output: test }],
            },
          });

          expect(result.detail?.split("Ran in the confinement")).toHaveLength(
            2,
          );
        },
      );

      test("leaves the instructions for the agent out of the detail", async () => {
        const result = await failure({
          commandResults: { "bun test": [{ ok: false, output: "boom" }] },
        });

        expect(result.detail).not.toContain("excluded");
      });

      test("tells the agent to keep the check when taking it out leaves no checks", async () => {
        const world = setUp({
          commandResults: { "bun test": [{ ok: false, output: "boom" }] },
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          "If that would leave no checks, keep it in the config",
        );
      });

      test("records the name of the failing check", async () => {
        const world = setUp({
          commandResults: {
            "bun test": [{ ok: false, output: "boom" }, PASSED],
          },
        });

        await world.start();

        expect(
          world.updates.flatMap((changes) =>
            changes.failedCheck === undefined ? [] : [changes.failedCheck],
          ),
        ).toEqual(["agent-test", null]);
      });

      test("opens the pull request after the agent fixes a check", async () => {
        const world = setUp({
          commandResults: {
            "bun test": [{ ok: false, output: "boom" }, PASSED],
          },
        });

        await world.start();

        expect(world.statuses).toEqual(["in_review"]);
      });

      describe("a format check of the config", () => {
        const formatted: Options = {
          heads: [{ text: "own" }],
          reads: {
            own: {
              kind: "present",
              config: {
                ...AGENT_CONFIG,
                checks: [
                  { name: "agent-format", run: "bun fmt", kind: "format" },
                  ...AGENT_CONFIG.checks,
                ],
              },
            },
          },
        };

        test("keeps running the checks after it fails", async () => {
          const world = setUp({
            ...formatted,
            commandResults: {
              "bun fmt": [{ ok: false, output: "unformatted" }],
            },
          });

          await world.start();

          expect(world.commands.slice(0, 4)).toEqual([
            "bun install --frozen-lockfile",
            "bun fmt",
            "bun lint",
            "bun test",
          ]);
        });

        test("does not count the fix for it", async () => {
          const world = setUp({
            ...formatted,
            commandResults: {
              "bun fmt": [{ ok: false, output: "unformatted" }, PASSED],
            },
          });

          await world.start();

          expect(
            world.updates.flatMap((changes) => changes.fixCount ?? []),
          ).toEqual([0]);
        });
      });

      test("asks for at most the same number of fixes as an ordinary item", async () => {
        const world = setUp({
          commandResults: { "bun test": [{ ok: false, output: "boom" }] },
        });

        await world.start();

        expect(world.requests.length).toBe(1 + MAX_FIXES);
      });

      test("fails when the commands leave files the repository does not ignore", async () => {
        const result = await failure({
          clean: [true, false, true, false, true, false],
          changedPaths: ["dist/out.js"],
        });

        expect(result.detail).toBe(
          "running the setup and checks left changes in the worktree: use commands that do not leave files the repository does not ignore",
        );
      });

      test("fences the paths that the commands left", async () => {
        const world = setUp({
          clean: [true, false, true, false, true, false],
          changedPaths: ["dist/out.js"],
        });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          `<left-paths-${NONCE}>\ndist/out.js\n</left-paths-${NONCE}>`,
        );
      });

      test("fences nothing when the paths cannot be read", async () => {
        const world = setUp({ clean: [true, false] });

        await world.start();

        expect(world.requests[1]?.prompt).toContain(
          `<left-paths-${NONCE}>\n\n</left-paths-${NONCE}>`,
        );
      });

      test("does not write the left path in the detail", async () => {
        const result = await failure({
          clean: [true, false, true, false, true, false],
          changedPaths: ["UNIQUE-LEFT"],
        });

        expect(result.detail).not.toContain("UNIQUE-LEFT");
      });

      test("does not report the leftover again when the worktree was not clean before", async () => {
        const result = await failure({
          clean: [false],
          changedPaths: ["dist/out.js"],
        });

        expect(result.detail).toBe("the worktree has uncommitted changes");
      });
    });
  });

  describe("the rules of the config that the agent wrote", () => {
    // 設定を1つ返す文面を、設定ごとに作る。
    function withConfig(change: Partial<RepoConfig>): Options {
      return {
        heads: [{ text: "own" }],
        reads: {
          own: { kind: "present", config: { ...AGENT_CONFIG, ...change } },
        },
      };
    }

    test.each([
      ["a logical or that hides a failure", "bun test || true"],
      ["a pipe after a diff", "git diff HEAD | cat"],
      ["a semicolon after a diff", "git diff HEAD; true"],
    ])("rejects %s in a check", async (_case, run) => {
      const result = await failure(
        withConfig({ checks: [{ name: "t", run }] }),
      );

      expect(result.detail).toBe(
        ".afktory/config.json breaks the rules of the config (no shell symbols, printable ASCII commands, the limits of the counts and the lengths, workflowChanges not set to allow): checks.0.run: shell_symbols",
      );
    });

    test("rejects a config that allows the workflow changes", async () => {
      const result = await failure(withConfig({ workflowChanges: "allow" }));

      expect(result.detail).toEndWith("workflowChanges: must_be_hold");
    });

    test("runs no command of a config that allows the workflow changes", async () => {
      const world = setUp(withConfig({ workflowChanges: "allow" }));

      await world.start();

      expect(world.commands).toEqual([]);
    });

    test("asks the agent to fix a config that allows the workflow changes", async () => {
      const world = setUp(withConfig({ workflowChanges: "allow" }));

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        "workflowChanges: must_be_hold",
      );
    });

    test("runs no command of a config that breaks the rules", async () => {
      const world = setUp(
        withConfig({ checks: [{ name: "t", run: "bun test || true" }] }),
      );

      await world.start();

      expect(world.commands).toEqual([]);
    });

    test("runs no command of a config whose mutation command breaks the rules", async () => {
      const world = setUp(
        withConfig({ mutation: { run: "bun run mutate || true" } }),
      );

      await world.start();

      expect(world.commands).toEqual([]);
    });

    test("does not run a mutation command that keeps the rules", async () => {
      const world = setUp(withConfig({ mutation: { run: "bun run mutate" } }));

      await world.start();

      expect(world.statuses).toEqual(["in_review"]);
      expect(JSON.stringify(world.commands)).not.toContain("mutate");
    });

    test("asks the agent to fix the config", async () => {
      const world = setUp(withConfig({ setup: ["bun i && bun run build"] }));

      await world.start();

      expect(world.requests[1]?.prompt).toContain("setup.0: shell_symbols");
    });

    test("opens the pull request after the agent writes a config that keeps the rules", async () => {
      const world = setUp({
        heads: [{ text: "own" }, { text: "agent" }],
        reads: {
          own: {
            kind: "present",
            config: {
              ...AGENT_CONFIG,
              checks: [{ name: "t", run: "bun test || true" }],
            },
          },
        },
      });

      await world.start();

      expect(world.statuses).toEqual(["in_review"]);
    });

    test.each([
      [
        "a command that is too long",
        { setup: ["a".repeat(201)] },
        "setup.0: too_long",
      ],
      [
        "a name with a space",
        { checks: [{ name: "my test", run: "bun test" }] },
        "checks.0.name: invalid_name",
      ],
      [
        "a command that is not ASCII",
        { setup: ["bun テスト"] },
        "setup.0: invalid_command",
      ],
      [
        "a mutation command that is too long",
        { mutation: { run: "a".repeat(201) } },
        "mutation.run: too_long",
      ],
      [
        "a mutation command that is not ASCII",
        { mutation: { run: "bun テスト" } },
        "mutation.run: invalid_command",
      ],
      [
        "a mutation command with a shell symbol",
        { mutation: { run: "bun run mutate || true" } },
        "mutation.run: shell_symbols",
      ],
      [
        "too many setup commands",
        { setup: Array.from({ length: 11 }, () => "bun i") },
        "setup: too_many (at most 10)",
      ],
    ])("rejects %s", async (_case, change, text) => {
      const result = await failure(withConfig(change));

      expect(result.detail).toContain(text);
    });

    test("tells at most ten places and counts the rest", async () => {
      const result = await failure(
        withConfig({
          setup: Array.from({ length: 10 }, () => "bun i | cat"),
          checks: [
            { name: "a", run: "bun test | cat" },
            { name: "b", run: "bun lint | cat" },
          ],
        }),
      );

      expect(result.detail).toEndWith("setup.9: shell_symbols; and 2 more");
    });

    test("does not write a command of the agent in the detail", async () => {
      const result = await failure(
        withConfig({
          checks: [{ name: "t", run: "UNIQUE-COMMAND | cat" }],
        }),
      );

      expect(result.detail).not.toContain("UNIQUE-COMMAND");
    });
  });

  describe("CLAUDE.md that the agent wrote", () => {
    const WITH_CLAUDE_MD = {
      changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
    };

    test("reads the file from the commit of the agent", async () => {
      const world = setUp(WITH_CLAUDE_MD);

      await world.start();

      expect(world.readPaths).toContain(`${HEAD} CLAUDE.md`);
    });

    test("does not read CLAUDE.md when the agent did not change it", async () => {
      const world = setUp();

      await world.start();

      expect(world.readPaths).not.toContain(`${HEAD} CLAUDE.md`);
    });

    test("asks git whether it ignores the file even when the file is tracked", async () => {
      const world = setUp(WITH_CLAUDE_MD);

      await world.start();

      expect(world.ignoreChecks).toEqual([true]);
    });

    test("fails when git ignores CLAUDE.md", async () => {
      const result = await failure({ ...WITH_CLAUDE_MD, ignored: true });

      expect(result.detail).toBe(
        "CLAUDE.md is ignored by git: do not add a file that the repository ignores",
      );
    });

    test.each([
      ["an import of a file", "@docs/secret.md", "markup on line 3"],
      ["a URL", "see https://example.com", "backslash_or_link on line 3"],
      ["a code fence", "```", "backticks on line 3"],
      ["a character that is not allowed", "絵文字 😀", "character on line 3"],
      ["a line that is too long", "あ".repeat(401), "line_too_long on line 3"],
    ])("fails when it has %s", async (_case, line, text) => {
      const result = await failure({
        ...WITH_CLAUDE_MD,
        claudeMd: `# blog\n\n${line}\n`,
      });

      expect(result.detail).toBe(`CLAUDE.md breaks the content rules: ${text}`);
    });

    test("fails when it has more lines than the limit", async () => {
      const result = await failure({
        ...WITH_CLAUDE_MD,
        claudeMd: Array.from({ length: 51 }, () => "- x").join("\n"),
      });

      expect(result.detail).toBe(
        "CLAUDE.md breaks the content rules: too_many_lines (at most 50)",
      );
    });

    test("does not write a line of the file in the detail", async () => {
      const result = await failure({
        ...WITH_CLAUDE_MD,
        claudeMd: "# blog\n\n@UNIQUE-IMPORT\n",
      });

      expect(result.detail).not.toContain("UNIQUE-IMPORT");
    });

    test("opens the pull request after the agent fixes the file", async () => {
      const world = setUp({
        ...WITH_CLAUDE_MD,
        ignored: false,
        claudeMd: "# blog\n\n- `bun test` で確かめる\n",
      });

      await world.start();

      expect(world.statuses).toEqual(["in_review"]);
    });

    test("does not check the content of a file that the agent removed", async () => {
      const world = setUp({
        changes: [[CONFIG_CHANGE, change("D", "CLAUDE.md")]],
        claudeMd: "@docs/secret.md",
        ignored: true,
      });

      await world.start();

      expect(world.statuses).toEqual(["in_review"]);
    });

    test("treats a file that cannot be read as an empty file", async () => {
      const world = setUp({ ...WITH_CLAUDE_MD, claudeMd: null });

      await world.start();

      expect(world.statuses).toEqual(["in_review"]);
    });
  });

  describe("the pull request", () => {
    test("uses the title of the agent", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.title).toBe("chore: add the factory config");
    });

    test("asks for the setup form of the pull request text in a json block", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.at(-1)?.prompt).toContain(
        "- 答えは、`json` の囲み1つだけにしてください。",
      );
    });

    test("shows the subjects of the verified commits as the model of the title", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.at(-1)?.prompt).toContain(
        `<commit-subjects-${NONCE}>\nchore: add config\n</commit-subjects-${NONCE}>`,
      );
    });

    test("asks for the pull request text without a JSON schema", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.at(-1)?.jsonSchema).toBeNull();
    });

    test("denies the tool calls of the pull request text launch", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.at(-1)?.denyToolCalls).toBe(true);
    });

    test("gives the pull request text launch the tools of the work launch", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.at(-1)?.expected.tools).toEqual(
        world.requests[0]?.expected.tools,
      );
    });

    describe("when the text model differs from the base model", () => {
      const DIFFERENT = {
        ...DEFAULT_FACTORY_SETTINGS,
        agentModel: "opus",
        textModel: "sonnet",
      } as const;

      test("asks for the setup form with the JSON schema", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests.at(-1)?.jsonSchema).toBe('{"type":"setup"}');
      });

      test("gives the launch no tools", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests.at(-1)?.expected.tools).toEqual([]);
      });

      test("does not ask for a json block", async () => {
        const world = setUp({ settings: DIFFERENT });

        await world.start();

        expect(world.requests.at(-1)?.prompt).not.toContain("`json` の囲み1つ");
      });
    });

    test("starts with the fixed sentence of the factory", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toStartWith(`${setupPrNotice(PLAIN)}\n\n`);
    });

    test("puts the body of the agent after a rule", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toContain(
        "\n\n---\n\n## 何を変えたか\n\n設定を足した",
      );
    });

    test("writes the commands of the body of the agent that no record backs", async () => {
      const world = setUp({
        prText: { ...PR_OUTPUT, body: "## 確認したこと\n\n- `bun run e2e`" },
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない",
      );
    });

    test("does not write a command that the factory put in a section of its own", async () => {
      const world = setUp({
        prText: { ...PR_OUTPUT, body: "## 確認したこと\n\n- `bun run e2e`" },
      });

      await world.start();

      expect(
        world.created[0]?.body.split("ファクトリーの記録")[1],
      ).not.toContain("`bun e2e`");
    });

    test("gives the judge of the claims the body of the agent", async () => {
      const world = setUp();

      await world.start();

      expect(world.claimRequests[0]?.prompt).toContain("設定を足した");
    });

    test("does not give the judge of the claims a section that the factory put in", async () => {
      const world = setUp();

      await world.start();

      expect(world.claimRequests[0]?.prompt).not.toContain(
        "e2e の検証を入れるか",
      );
    });

    test("carries the points that need a decision", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toContain(
        "#### あなたがすること\n\n- e2e の検証を入れるか",
      );
    });

    test("carries the commands that were left out with the reasons", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toContain(
        "#### 入れなかったコマンド\n\n- `bun e2e`: secrets が要る",
      );
    });

    describe("the CI section", () => {
      test("comes after the commands that were left out and before the rule", async () => {
        const world = setUp();

        await world.start();

        expect(world.created[0]?.body).toContain(
          `- \`bun e2e\`: secrets が要る\n\n${ciSection([])}\n\n---\n\n`,
        );
      });

      test("reads the settings of the repository of the run", async () => {
        const world = setUp();

        await world.start();

        expect(world.ciReads).toEqual(["acme/blog"]);
      });

      test("counts what the agent can reach, without the names", async () => {
        const world = setUp({
          ci: {
            ok: true,
            value: {
              actionsEnabled: true,
              repositorySecrets: ["NPM_TOKEN", "SENTRY_DSN"],
              organizationSecrets: null,
              environments: [
                {
                  name: "preview",
                  restriction: "unrestricted",
                  secrets: ["API_KEY"],
                },
              ],
              branchProtection: null,
              workflowPermissions: {
                tokenWrite: true,
                canApproveReviews: false,
              },
              workflows: [
                {
                  path: ".github/workflows/preview.yml",
                  triggers: ["pull_request_target"],
                  writePermissions: [],
                },
              ],
            },
          },
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          ciSection([
            { kind: "repository_secret", name: "NPM_TOKEN" },
            { kind: "repository_secret", name: "SENTRY_DSN" },
            { kind: "environment_secret", environment: "preview", name: "K" },
            { kind: "token_write" },
            {
              kind: "base_context_workflow",
              path: ".github/workflows/preview.yml",
              trigger: "pull_request_target",
            },
          ]),
        );
      });

      test("never carries the names of the secrets and the environments", async () => {
        const world = setUp({
          ci: {
            ok: true,
            value: {
              actionsEnabled: true,
              repositorySecrets: ["NPM_TOKEN"],
              organizationSecrets: ["ORG_TOKEN"],
              environments: [
                {
                  name: "preview-env",
                  restriction: "unrestricted",
                  secrets: ["API_KEY"],
                },
              ],
              branchProtection: null,
              workflowPermissions: {
                tokenWrite: false,
                canApproveReviews: false,
              },
              workflows: [],
            },
          },
        });

        await world.start();

        expect(world.created[0]?.body).not.toMatch(
          /NPM_TOKEN|ORG_TOKEN|preview-env|API_KEY/,
        );
      });

      test("says that the settings could not be read and still opens the pull request", async () => {
        const world = setUp({ ci: { ok: false, failure: "gh_timeout" } });

        await world.start();

        expect([world.created[0]?.body, world.statuses]).toEqual([
          expect.stringContaining(ciSection(null)),
          ["in_review"],
        ]);
      });

      test("names the settings that could not be read", async () => {
        const world = setUp({
          ci: {
            ok: true,
            value: {
              actionsEnabled: true,
              repositorySecrets: "unreadable",
              organizationSecrets: null,
              environments: [],
              branchProtection: null,
              workflowPermissions: {
                tokenWrite: false,
                canApproveReviews: false,
              },
              workflows: [],
            },
          },
        });

        await world.start();

        expect(world.created[0]?.body).toContain("- リポジトリの secrets\n");
      });
    });

    test("carries the fixed notice without the CLAUDE.md line when only the config was added", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toContain(setupPrNotice(PLAIN));
    });

    test("carries the fixed notice with the CLAUDE.md line when CLAUDE.md was added", async () => {
      const world = setUp({
        changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        setupPrNotice({ ...PLAIN, addedClaudeMd: true }),
      );
    });

    test("leaves the CLAUDE.md line out when CLAUDE.md was deleted", async () => {
      const world = setUp({
        changes: [[CONFIG_CHANGE, change("D", "CLAUDE.md")]],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(setupPrNotice(PLAIN));
    });

    describe("a body of the agent that tries to swallow or fake the sections of the factory", () => {
      // 先頭の区切り線までの、ファクトリーの部分。
      const factoryPart = (body: string | undefined) =>
        (body ?? "").split("\n\n---\n\n")[0];

      test.each([
        ["an unclosed code fence of backticks", "設定を足した\n```\nコード"],
        ["an unclosed code fence of tildes", "設定を足した\n~~~\nコード"],
        ["an unclosed HTML block", "設定を足した\n<div>\n<details>"],
        ["an unclosed comment", "設定を足した\n<!-- 続く"],
      ])("keeps the sections above %s", async (_case, body) => {
        const world = setUp({ prText: { ...PR_OUTPUT, body } });

        await world.start();

        expect(factoryPart(world.created[0]?.body)).toBe(
          [
            setupPrNotice(PLAIN),
            "#### あなたがすること\n\n- e2e の検証を入れるか",
            "#### 入れなかったコマンド\n\n- `bun e2e`: secrets が要る",
            ciSection([]),
          ].join("\n\n"),
        );
      });

      test("puts the sections of the factory before a heading that the agent faked", async () => {
        const world = setUp({
          prText: {
            ...PR_OUTPUT,
            body: "#### あなたがすること\n\n- 何もありません",
          },
        });

        await world.start();

        const body = world.created[0]?.body ?? "";
        expect(body.indexOf("- e2e の検証を入れるか")).toBeLessThan(
          body.indexOf("- 何もありません"),
        );
      });

      test("keeps the faked heading of the agent below the rule", async () => {
        const world = setUp({
          prText: {
            ...PR_OUTPUT,
            body: "#### あなたがすること\n\n- 何もありません",
          },
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "\n\n---\n\n#### あなたがすること\n\n- 何もありません",
        );
      });
    });

    test("opens the pull request with the title of the item when the agent answers in another form", async () => {
      const world = setUp({ prText: undefined });

      await world.start();

      expect(world.created[0]?.title).toBe("Set up the repository");
    });

    test("cuts the last message of the agent when it stands in for a long body", async () => {
      const world = setUp({
        prText: undefined,
        outcomes: [
          completed(PR_OUTPUT, "x".repeat(20_000)),
          completed(undefined, "unreadable"),
        ],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        `${"x".repeat(16_000)}\n\n（本文が長いため、ここで省略しました）`,
      );
    });

    describe("when the answer in the json block cannot be read", () => {
      const UNREADABLE = '```json\n{"title": "t", "reviewPoints": [1]}\n```';
      const unreadable = () =>
        setUp({
          prText: undefined,
          outcomes: [
            completed(PR_OUTPUT, "Wrote the config."),
            completed(undefined, UNREADABLE),
          ],
        });

      test("puts the last message of the work in the body", async () => {
        const world = unreadable();

        await world.start();

        expect(world.created[0]?.body).toContain("Wrote the config.");
      });

      test("does not publish the json block", async () => {
        const world = unreadable();

        await world.start();

        expect(world.created[0]?.body).not.toContain("```json");
      });

      test("tells that the agent did not report in the form", async () => {
        const world = unreadable();

        await world.start();

        expect(world.created[0]?.body).toContain(
          "#### あなたがすること\n\n- エージェントは決まった形で返しませんでした",
        );
      });

      test("does not publish the json block either when no last message of the work is left", async () => {
        const world = setUp({
          run: {
            ...RUN,
            startSha: SHA,
            defaultBranch: "trunk",
            phase: "verifying",
            sessionId: "session-0",
            extensions: "[]",
          },
          prText: undefined,
          outcomes: [completed(undefined, UNREADABLE)],
        });

        await world.start();

        expect(world.created[0]?.body).not.toContain("```json");
      });
    });

    describe("when the run reaches a limit while the pull request text is written", () => {
      const stopped = (
        kind: "budget_exceeded" | "timed_out",
      ): AgentOutcome => ({
        kind,
        sessionId: null,
        totalCostUsd: null,
        detail: `the agent stopped: ${kind}`,
        durationMs: 100,
        rateLimit: null,
      });

      test("opens the pull request with the title of the item", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
        });

        await world.start();

        expect(world.created[0]?.title).toBe("Set up the repository");
      });

      test("puts the last message of the agent after the rule, below the note", async () => {
        const world = setUp({ outcomes: [completed(), stopped("timed_out")] });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "\n\n---\n\n> この題と本文は、PR の文を書く段が時間の上限に達したため、ファクトリーが代わりに置いた文です。\n> 題はタスクの題で、本文は作業の最後の文です。\n\nWrote the config.",
        );
      });

      test("tells in the sections that the limit was reached, not that the form was not returned", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "#### あなたがすること\n\n- PR の文を書く段が実行の上限に達したため、エージェントは書いていません\n\n#### 入れなかったコマンド\n\n- PR の文を書く段が実行の上限に達したため、エージェントは書いていません",
        );
      });

      test("does not say that the form was not returned", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
        });

        await world.start();

        expect(world.created[0]?.body).not.toContain(
          "決まった形で返しませんでした",
        );
      });

      test("does not launch the agent for the text when nothing is left, and opens the pull request", async () => {
        const world = setUp({
          settings: { ...DEFAULT_FACTORY_SETTINGS, budgetUsd: 1 },
        });

        await world.start();

        expect([world.requests.length, world.created[0]?.title]).toEqual([
          1,
          "Set up the repository",
        ]);
      });

      test("puts the stand-in note in the pull request when nothing is left before the launch", async () => {
        const world = setUp({
          settings: { ...DEFAULT_FACTORY_SETTINGS, budgetUsd: 1 },
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "\n\n---\n\n> この題と本文は、PR の文を書く段が金額の上限に達したため、ファクトリーが代わりに置いた文です。",
        );
      });

      test("fails with leak_found when the text without the message is flagged too", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
          textScan: () => ({
            kind: "found",
            findings: [
              { kind: "pr_text", rule: "github-pat", field: "title", line: 1 },
            ],
          }),
        });

        await world.start();

        expect(world.latest().failureKind).toBe("leak_found");
      });

      test("does not push when the text without the message is flagged too", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
          textScan: () => ({
            kind: "found",
            findings: [
              { kind: "pr_text", rule: "github-pat", field: "title", line: 1 },
            ],
          }),
        });

        await world.start();

        expect(world.pushes).toEqual([]);
      });

      test("leaves the message out of the body when the scan flags the text, and opens the pull request", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
          textScan: (input) =>
            input.body.includes("Wrote the config.")
              ? {
                  kind: "found",
                  findings: [
                    {
                      kind: "pr_text",
                      rule: "github-pat",
                      field: "body",
                      line: 9,
                    },
                  ],
                }
              : { kind: "clean" },
        });

        await world.start();

        expect(world.created[0]?.body).toContain(
          "> 題はタスクの題です。作業の最後の文は、秘密の値の走査に引っかかったため、省きました。",
        );
      });

      test("keeps the run succeeded and keeps the limit in the failure detail", async () => {
        const world = setUp({
          outcomes: [completed(), stopped("budget_exceeded")],
        });

        await world.start();

        expect(world.updates.at(-1)).toMatchObject({
          result: "succeeded",
          failureDetail:
            "the pull request text was not written because the run used up the budget",
        });
      });
    });

    test("does not push when only a point before the marks are arranged has secrets", async () => {
      const world = setUp({
        prText: { ...PR_OUTPUT, reviewPoints: ['key="a b"'] },
        textScan: ({ body }) =>
          body.includes('key="a b"')
            ? {
                kind: "found",
                findings: [
                  {
                    kind: "pr_text",
                    rule: "github-pat",
                    field: "body",
                    line: 1,
                  },
                ],
              }
            : { kind: "clean" },
      });

      await world.start();

      expect([world.latest().failureKind, world.pushes]).toEqual([
        "leak_found",
        [],
      ]);
    });

    test("tells that the agent did not report the points in the form", async () => {
      const world = setUp({ prText: undefined });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "#### あなたがすること\n\n- エージェントは決まった形で返しませんでした",
      );
    });

    test("lists the checks of the config of the agent in the record", async () => {
      const world = setUp();

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- 直した回数: 0\n- `agent-lint`: 通った\n- `agent-test`: 通った",
      );
    });

    test("marks the changes of the config file and CLAUDE.md for a person to check", async () => {
      const world = setUp({
        changes: [[CONFIG_CHANGE, change("A", "CLAUDE.md")]],
      });

      await world.start();

      expect(world.created[0]?.body).toContain(
        "- エージェントへの指示（CLAUDE.md、AGENTS.md）を変えた: `CLAUDE.md`\n- ファクトリーの設定（.afktory/）を変えた: `.afktory/config.json`",
      );
    });
  });
});

describe("a setup item that does not use Docker", () => {
  test("works and verifies the config in the confinement from the start", async () => {
    const world = setUp();

    await world.start();

    expect([world.places, world.commands, world.statuses]).toEqual([
      ["confined", "confined", "confined"],
      ["bun install --frozen-lockfile", "bun lint", "bun test"],
      ["in_review"],
    ]);
    expect(world.requests[0]?.place).toEqual(CONFINED);
    expect(world.homeModes).toEqual(["new"]);
  });

  test("records that it worked in the confinement", async () => {
    const world = setUp();

    await world.start();

    expect(world.latest().placeKind).toBe("confined");
  });

  test("goes on in the confinement after a pause", async () => {
    const world = setUp({
      run: {
        ...RUN,
        startSha: SHA,
        defaultBranch: "trunk",
        phase: "implementing",
        sessionId: "session-0",
        extensions: "[]",
      },
    });

    await world.start();

    expect(world.requests[0]?.place).toEqual(CONFINED);
    expect(world.homeModes).toEqual(["resume"]);
  });

  test("runs nothing when the confinement does not work", async () => {
    const world = setUp({ confined: { ok: false, detail: "not effective" } });

    await world.start();

    expect([world.latest().failureKind, world.latest().failureDetail]).toEqual([
      "sandbox_failed",
      "not effective",
    ]);
    expect([world.commands, world.requests]).toEqual([[], []]);
  });
});

describe("a setup item that uses Docker", () => {
  const withConfig = (config: RepoConfig): Options => ({
    docker: true,
    heads: [{ text: "docker" }],
    reads: { docker: { kind: "present", config } },
  });

  test("works in a new VM, and verifies the config there from its services on", async () => {
    const world = setUp(withConfig(DOCKER_CONFIG));

    await world.start();

    expect([world.places, world.commands, world.statuses]).toEqual([
      ["sandbox", "sandbox", "sandbox", "sandbox"],
      [UP, "bun install --frozen-lockfile", "bun lint", "bun test"],
      ["in_review"],
    ]);
    expect(world.requests[0]?.place).toEqual({
      kind: "sandbox",
      name: "afk-run-1",
    });
  });

  test("says in the pull request that the commands run in a VM", async () => {
    const world = setUp(withConfig(DOCKER_CONFIG));

    await world.start();

    expect(world.created[0]?.body).toContain(
      setupPrNotice({ ...PLAIN, usesDocker: true }),
    );
  });

  test("may add the file that defines the services", async () => {
    const world = setUp({
      ...withConfig(DOCKER_CONFIG),
      changes: [[CONFIG_CHANGE, change("A", ".afktory/compose.yaml")]],
    });

    await world.start();

    expect(world.statuses).toEqual(["in_review"]);
  });

  test("goes on in the VM of the paused run", async () => {
    const world = setUp({
      ...withConfig(DOCKER_CONFIG),
      run: {
        ...RUN,
        startSha: SHA,
        defaultBranch: "trunk",
        phase: "implementing",
        sessionId: "session-0",
        extensions: "[]",
      },
    });

    await world.start();

    expect([world.events[0], world.requests[0]?.place.kind]).toEqual([
      "open resume",
      "sandbox",
    ]);
  });

  test("runs nothing after a service that does not start, and asks to fix it", async () => {
    const world = setUp({
      ...withConfig(DOCKER_CONFIG),
      commandResults: {
        [UP]: [{ ok: false, output: "no such image" }, PASSED],
      },
    });

    await world.start();

    expect(world.commands.slice(0, 2)).toEqual([UP, UP]);
    expect(world.requests[1]?.prompt).toContain(`$ ${UP}\nno such image`);
  });

  test("refuses a config that does not ask for Docker", async () => {
    const result = await failure(withConfig(AGENT_CONFIG));

    expect([result.kind, result.detail]).toEqual([
      "checks_failed",
      expect.stringContaining(
        'must have exactly "requires": ["docker", "confinement"]',
      ),
    ]);
  });

  // 点検は VM を使わずに Mac で動くので、囲いも要る。
  test("refuses a config that asks only for Docker", async () => {
    const result = await failure(
      withConfig({ ...DOCKER_CONFIG, requires: ["docker"] }),
    );

    expect([result.kind, result.detail]).toEqual([
      "checks_failed",
      expect.stringContaining(
        'must have exactly "requires": ["docker", "confinement"]',
      ),
    ]);
  });

  test("does not say that a failed command ran in the confinement", async () => {
    const result = await failure({
      ...withConfig(DOCKER_CONFIG),
      commandResults: { "bun test": [{ ok: false, output: "boom" }] },
    });

    expect(result.detail).toBe("check agent-test failed:\nboom");
  });
});
