import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import { createJoinableStatus } from "@/server/application/join-conflict-resolution";
import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type { EntryReplyDraft } from "@/server/application/ports/entry-replies";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { FoundRepository } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import type { ReviewResolutionHold } from "@/server/application/review-resolution-hold";
import { createRunControl } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
import type { RunWorkItemDeps } from "@/server/application/run-work-item-context";
import {
  fakeContext,
  NO_GIT,
  TRAILER,
} from "@/server/application/run-work-item-context.test-support";
import { createStartBlocks } from "@/server/application/start-blocks";
import { createStartNextWorkItem } from "@/server/application/start-next-work-item";
import type { StageExtensions } from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { ENTRY_REPLIES_FORMAT } from "@/server/infrastructure/agent/entry-replies";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { SEMVER_RANGES } from "@/server/infrastructure/npm/semver-range";

// 本物の SQLite の上で、着手の確かめから実行の終わりまでを流す。
// 保存先(実行、タスク、依頼)と、答えの形(`ENTRY_REPLIES_FORMAT`)は本物で、git と GitHub とエージェントはメモリの偽にする。
// 偽のエージェントは、答えを頼まれたときだけ、本物の形で答えを返す。
// 既定は、確認待ちの PR への修正の実行である。レビューの実行は、`deps` と `git` と `agent` を足して流す。
// 連鎖のテスト(`*.chain.medium.test.ts`)が、前の段の出力から実行を始めるために使う。

/** 修正の実行が push するコミット。 */
export const PUSHED_COMMIT = "d".repeat(40);

const EMPTY_STAGE: StageExtensions = {
  stage: "repository",
  sha: null,
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

const CONFIG: RepoConfig = {
  setup: [],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

function foundOf(fullName: string): { ok: true; value: FoundRepository } {
  return {
    ok: true,
    value: {
      viewerLogin: "kumo-labs",
      repository: {
        githubId: "R_1",
        fullName,
        isPrivate: false,
        isArchived: false,
        permission: "WRITE",
        owner: { kind: "organization", login: "acme", viewerIsMember: true },
      },
    },
  };
}

type Completed = Extract<AgentOutcome, { kind: "completed" }>;

function completed(overrides: Partial<Completed> = {}): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 1,
    resultText: "Done.",
    structuredOutput: undefined,
    durationMs: 1000,
    rateLimit: null,
    ...overrides,
  };
}

/** 実行の、偽の世界の設定。 */
export type RunWorldOptions = {
  /** 時刻。実行とタスクに書く。 */
  readonly now: () => Date;
  /** PR を作った実行が、最後に push したコミット。origin の PR のブランチの先頭でもある。 */
  readonly originHead: string;
  /** 着手のコミット。 */
  readonly startSha: string;
  /** 作業するリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  /** PR のブランチの名前。作業のフォルダが、このブランチにある。 */
  readonly branch: string;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果。省くと、いつも付いている。 */
  readonly findingHolds?: Pick<FindingFixHolds, "labelOf">;
  /** 衝突の自動の解消を、レビューのために待たせるか。省くと、待たせない。 */
  readonly reviewHold?: ReviewResolutionHold;
  /** 設定。省くと、自動進行が入った既定の設定。 */
  readonly settings?: Partial<FactorySettings>;
  /** エージェントが足すコミットがあるか。あれば、検証を通して push し、PR の先頭が動く。省くと、ない。 */
  readonly commits?: boolean;
  /** 依頼の中身の数を受けて、エージェントが返す答え。省くと、答えない。 */
  readonly replies?: (entryCount: number) => readonly EntryReplyDraft[];
  /** 着手の確かめが読む、プロダクトの保存先。省くと、プロダクトなし(修正の実行は、プロダクトを読まない)。 */
  readonly products?: Pick<ProductRepository, "list" | "findById">;
  /** 実行の ports のうち、差し替えるもの。 */
  readonly deps?: Partial<RunWorkItemDeps>;
  /** git のうち、差し替えるもの。 */
  readonly git?: Partial<GitWorkspace>;
  /** エージェントの呼び出しへの答えか、結果を受ける前に止まった終わり方。答えを返さない(undefined)ものは、既定の答えにする。 */
  readonly agent?: (
    request: AgentRequest,
  ) =>
    | Partial<Omit<Completed, "kind">>
    | Exclude<AgentOutcome, Completed>
    | undefined;
};

/**
 * 着手の確かめと、実行そのものを、1つの DB の上で組む。
 *
 * @param db 本物の保存先。
 * @param options 偽の世界の設定。
 * @returns `startNext` は着手の確かめを1回流す。`settled` は、始めた実行がすべて終わるのを待つ。
 *   `runWorkItem` は、着手の確かめを通さずに、実行を1回流す。
 *   `pullRequestHead` は、偽の GitHub の PR の先頭。push で動く。`pushes` は、push した向き先とコミット。
 */
export function createRunWorld(db: AppDatabase, options: RunWorldOptions) {
  const control = createRunControl();
  const runs = createSqliteRunRepository(db);
  const workItems = createSqliteWorkItemRepository(db);
  const changeRequests = createSqliteChangeRequestRepository(db);
  const settings: FactorySettings = {
    ...DEFAULT_FACTORY_SETTINGS,
    autoRun: true,
    pullRequestReview: true,
    reviewFindingFix: true,
    ...options.settings,
  };
  const pushes: string[] = [];
  const head = { current: options.originHead };
  // 頼みごとに、中身の数を読むための、依頼の中身の数。
  let entryCount = 0;
  const { deps: base } = fakeContext(options.now());
  const git = {
    ...NO_GIT,
    sync: async () => ({
      ok: true as const,
      defaultBranch: "main",
      sha: "e".repeat(40),
      branchHead: head.current,
    }),
    isAncestor: async () => true,
    mergeBase: async () => options.startSha,
    readFile: async () => "config",
    readTreeFile: async () => ({ kind: "absent" as const }),
    supportsMergeResolution: async () => true,
    restoreWorktree: async () => undefined,
    hasWorktree: async () => true,
    removeWorktree: async () => undefined,
    currentBranch: async () => options.branch,
    commitsBetween: async () =>
      options.commits === true
        ? [
            {
              sha: PUSHED_COMMIT,
              message: `fix: apply the request\n\n${TRAILER}`,
            },
          ]
        : [],
    branchHead: async () =>
      options.commits === true ? PUSHED_COMMIT : head.current,
    isClean: async () => true,
    changesSince: async () => [],
    treeDiff: async () => [],
    listSymlinks: async () => [],
    writePatch: async () => undefined,
    ...options.git,
  };
  const pullRequestStatus = (): PullRequestStatus => ({
    state: "open",
    mergeable: "mergeable",
    baseRefName: "main",
    headSha: head.current,
    approved: false,
    autoMerge: false,
  });
  let nextId = 0;
  const runWorkItem = createRunWorkItem({
    ...base,
    runs,
    workItems,
    changeRequests,
    control,
    settings: { get: () => settings },
    clock: { now: options.now },
    git,
    commands: { run: async () => ({ ok: true, output: "" }) },
    agent: {
      run: async (request: AgentRequest) => {
        // PR の本文の主張の判定は、ほかの起動と数えない。答えは、主張を1つも挙げない(`fakeContext` の `claimJudge`)。
        if (request.launchLabel === "claim_checking") return completed();
        // 実物のエージェントと同じく、`system/init` を受けた時点で、セッションを知らせる。起動の記録と、続けるセッションが決まる。
        request.onInit({
          sessionId: "session-1",
          claudeCodeVersion: null,
          model: null,
        });
        // 答えを頼む呼び出しだけが、本物の形の答えを持つ。作業の呼び出しは、何も返さない。
        const answer = { replies: options.replies?.(entryCount) ?? [] };
        if (request.jsonSchema === ENTRY_REPLIES_FORMAT.jsonSchema) {
          return completed({ structuredOutput: answer });
        }
        // 続けるセッションのキャッシュを読む起動は、形を渡さず、`json` の囲みの文で答える。`options.agent` が答えを持つ起動(レビューの報告)は、それを先に使う。
        const own = options.agent?.(request);
        if (request.denyToolCalls === true && own === undefined) {
          return completed({
            resultText: ["```json", JSON.stringify(answer), "```"].join("\n"),
          });
        }
        return own !== undefined && "kind" in own ? own : completed(own);
      },
    },
    entryReplies: ENTRY_REPLIES_FORMAT,
    pullRequests: {
      addLabel: async () => ({ ok: true, detail: "" }),
      commentWithFiles: async () => ({ ok: true, detail: "" }),
      push: async ({ fullName, branch, sha }) => {
        pushes.push(`${fullName} ${branch} ${sha}`);
        head.current = sha;
        return { ok: true, detail: "" };
      },
      create: async () => {
        throw new Error("a revision run does not create a pull request");
      },
      findOpen: async () => {
        throw new Error("a revision run does not look for a pull request");
      },
      rewriteBody: async ({ rewrite }) => {
        rewrite("body");
        return { ok: true, detail: "" };
      },
      state: async () => pullRequestStatus(),
    },
    leaks: {
      scan: async () => ({ kind: "clean" as const }),
      scanText: async () => ({ kind: "clean" as const }),
    },
    packageRegistry: {
      lookup: async () => ({ kind: "missing" as const }),
      readRecord: async () => ({ kind: "missing" as const }),
    },
    packageRanges: SEMVER_RANGES,
    readOriginRequest: () => null,
    // 追加した依存の確認は、`bunfig.toml` と `.yarnrc.yml` を持たない世界では読まない。
    parseToml: (): unknown => ({}),
    parseYaml: (): unknown => ({}),
    checkPushTarget: async () => ({ kind: "clear" as const }),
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
    status: { recordRateLimit: () => undefined },
    pullRequestConflicts: { set: () => undefined },
    logError: () => undefined,
    log: () => undefined,
    readProductStage: async () => ({
      ok: true as const,
      stage: { ...EMPTY_STAGE, stage: "product" as const },
    }),
    readRepositoryStage: async () => EMPTY_STAGE,
    parseRepoConfig: (text: string | undefined) =>
      text === "config"
        ? { kind: "present" as const, config: CONFIG }
        : { kind: "missing" as const },
    cleanups: { schedule: () => undefined, take: () => undefined },
    joinableStatus: createJoinableStatus({
      runs,
      changeRequests,
      settings: { get: () => settings },
      pullRequests: options.deps?.pullRequests ?? {
        state: async () => pullRequestStatus(),
      },
      pullRequestConflicts: { has: () => false },
      reviewHold: options.reviewHold ?? (() => false),
    }),
    ids: { generate: () => `id-${(nextId += 1)}` },
    wait: async () => undefined,
    ...options.deps,
  });
  // 始めた実行の約束を控える。着手の確かめは、実行を待たずに返るため。
  const pending: Promise<void>[] = [];
  let nextRunId = 0;
  const startNext = createStartNextWorkItem({
    splits: createSqliteWorkItemSplitRepository(db),
    settings: { get: () => settings },
    runs,
    workItems,
    changeRequests,
    inputRequests: { listAnswered: () => [], countUnanswered: () => 0 },
    products: options.products ?? { list: () => [], findById: () => undefined },
    pullRequests: { findByWorkItem: () => undefined },
    usesDocker: () => false,
    docker: {
      refresh: async () => undefined,
      problem: () => null,
      dismiss: () => undefined,
    },
    sandboxes: { sharedByOf: () => null },
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
    },
    git: { branchTaken: async () => false },
    ghLogin: { check: async () => true },
    codexLogin: { check: async () => "logged_in" },
    leakScanner: { available: async () => true },
    checkRepository: async () => ({
      kind: "allowed",
      fullName: options.repository,
      githubId: "R_1",
    }),
    github: { findByName: async () => foundOf(options.repository) },
    configs: createRepositoryConfigs({
      git: {
        sync: async () => ({
          ok: true,
          defaultBranch: "main",
          sha: options.startSha,
        }),
        readFile: async () => undefined,
      },
      parseRepoConfig: () => ({ kind: "missing" }),
      clock: { now: options.now },
      onError: () => undefined,
    }),
    checkConfigs: async () => undefined,
    extensionChecks: {
      beginRound: () => ({
        check: async () => {
          throw new Error("no extension repository is linked");
        },
      }),
    },
    checkExtensions: async () => undefined,
    blocks: createStartBlocks(),
    // CI の終わりは待たない。
    reviewCiWait: {
      waits: async () => false,
      settle: () => undefined,
      keepOnly: () => undefined,
    },
    hold: { active: () => false },
    update: {
      reserveAutomatic: () => false,
      canReserveAutomatic: () => false,
    },
    patternJudging: { isJudging: () => false },
    findingHolds: options.findingHolds ?? { labelOf: () => "present" },
    reviewHold: options.reviewHold ?? (() => false),
    state: { record: () => undefined },
    clock: { now: options.now },
    ids: {
      generate: () => {
        nextRunId += 1;
        return `run-new-${nextRunId}`;
      },
    },
    control,
    runWorkItem: (runId) => {
      entryCount =
        changeRequests.findByRunId(runId)?.entries.length ?? entryCount;
      const running = runWorkItem(runId);
      pending.push(running);
      return running;
    },
    onRunSettled: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  return {
    startNext,
    settled: async () => {
      await Promise.all(pending);
    },
    pullRequestHead: () => head.current,
    pushes,
    /** 着手の確かめを通さずに、実行を1回流す。着手を自分で組むテストが使う。 */
    runWorkItem,
  };
}
