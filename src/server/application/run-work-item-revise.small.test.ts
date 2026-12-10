import { describe, expect, test } from "bun:test";

import type { PushTargetOutcome } from "@/server/application/check-push-target";
import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { EntryReply } from "@/server/application/ports/change-request-repository";
import type { EntryReplyDraft } from "@/server/application/ports/entry-replies";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  LeakScanInput,
  LeakScanResult,
} from "@/server/application/ports/leak-scanner";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import type { RepoConfig } from "@/server/application/ports/repo-config";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createRunControl } from "@/server/application/run-control";
import { createRunWorkItem } from "@/server/application/run-work-item";
import {
  fakeContext,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  type ChangeRequest,
  CONFLICT_ENTRY_BODY,
  FALLBACK_FIX_REPLY_BODY,
} from "@/server/domain/change-request";
import type { TreeChange } from "@/server/domain/ci-files";
import type {
  MergedExtensions,
  StageExtensions,
} from "@/server/domain/extension";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import type { WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-09T09:00:00.000Z");
// PR を作った実行の着手のコミット。
const START = "a".repeat(40);
// 修正の実行を始めたときの、origin の PR のブランチの先頭。範囲の起点になる。
const REMOTE_HEAD = "c".repeat(40);
// エージェントが足したコミット。
const NEW_COMMIT = "d".repeat(40);
// 準備の fetch が返す、既定のブランチの先頭。
const TARGET = "e".repeat(40);
// 人が既定のブランチを PR のブランチに取り込んだ後の、PR の基点。
const MERGED = "9".repeat(40);
const TRAILER = "Co-Authored-By: Claude <noreply@anthropic.com>";
const BRANCH = "feature/afk-12";
const WORKTREE = "/data/runs/run-1/worktree";
const PR_URL = "https://github.com/acme/blog/pull/7";

const CONFIG: RepoConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
  workflowChanges: "hold",
};

const REQUEST: ChangeRequest = {
  id: "request-1",
  workItemId: "item-1",
  originRunId: "run-1",
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Rename the helper to findPosts.",
      reply: null,
    },
  ],
  requestedAt: NOW,
  runId: "run-2",
  withdrawnAt: null,
};

// GitHub のコメントだけの依頼。画面と CLI で打った中身を持たない。
const GITHUB_ONLY: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "issue_comment",
      github: {
        nodeId: "IC_1",
        databaseId: 1,
        threadNodeId: null,
        path: null,
        line: null,
        originalLine: null,
        startLine: null,
        diffHunk: null,
        commitOid: null,
        outdated: false,
        commentedAt: NOW,
      },
      body: "Rename the helper to findPosts.",
      reply: null,
    },
  ],
};

// 答えを保存した後の依頼。公開の途中まで進んだ実行は、答えを書き終えている。
const REPLIED: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Rename the helper to findPosts.",
      reply: { kind: "fix", body: "Renamed the helper.", repliedAt: NOW },
    },
  ],
};

// 中身が2件の依頼。
const TWO_ENTRIES: ChangeRequest = {
  ...REQUEST,
  entries: [
    ...REQUEST.entries,
    {
      id: "entry-2",
      kind: "screen",
      github: null,
      body: "Add a test.",
      reply: null,
    },
  ],
};

// 質問に答えた後の依頼。
const ANSWERED: ChangeRequest = {
  ...REQUEST,
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Why is it named so?",
      reply: { kind: "answer", body: "On purpose.", repliedAt: NOW },
    },
  ],
};

const BASE_RUN = fakeContext(NOW).run;

// 準備の前の、修正の実行。PR を作った実行 run-1 から、写した値を持つ。
const REVISION: Run = {
  ...BASE_RUN,
  id: "run-2",
  attempt: 2,
  startSha: START,
  phase: "preparing",
  prNumber: 7,
  prUrl: PR_URL,
  originRunId: "run-1",
  baseSha: null,
};

const NEW_COMMIT_SIGNED = {
  sha: NEW_COMMIT,
  message: `fix: rename the helper\n\n${TRAILER}`,
};

const EMPTY_STAGE: StageExtensions = {
  stage: "repository",
  sha: START,
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

// PR の本文。人が書いた文の後に、前の流れの記録がある。
const PR_BODY =
  "人が書いた本文\n\n<details>\n\n<summary>ファクトリーの記録</summary>\n\n古い記録\n\n</details>";

function completed(
  overrides: Partial<Extract<AgentOutcome, { kind: "completed" }>> = {},
): AgentOutcome {
  return {
    kind: "completed",
    sessionId: "session-9",
    totalCostUsd: 1,
    resultText: "Renamed.",
    structuredOutput: undefined,
    durationMs: 60_000,
    rateLimit: null,
    ...overrides,
  };
}

function stopped(
  kind: "budget_exceeded" | "timed_out" | "error" | "usage_limited",
  rateLimit: RateLimitInfo | null = null,
): AgentOutcome {
  return {
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail: `the agent stopped: ${kind}`,
    durationMs: 100,
    rateLimit,
  };
}

// 利用の上限に達した知らせ。解除は1時間後。
const RESETS_AT = new Date(NOW.getTime() + 60 * 60 * 1000);
const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: RESETS_AT,
  limitType: "five_hour",
  windows: [{ key: "five_hour", utilization: 1, resetsAt: RESETS_AT }],
};

// 呼ぶたびに、次の値を返す。尽きたら最後の値を返し続ける。
function sequence<T>(values: readonly T[], fallback: T): () => T {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? fallback;
    index += 1;
    return value;
  };
}

function fileChange(path: string): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644" };
}

type Options = {
  run?: Run;
  /** 作業項目の今の状態。省くと進行中。 */
  itemStatus?: WorkItemStatus;
  /** この状態へ移そうとしたときに、作業項目が先に動かされていたことにする。 */
  movedBefore?: WorkItemStatus;
  sync?: Awaited<ReturnType<GitWorkspace["sync"]>>;
  /** origin の PR のブランチの先頭。null なら、ブランチがない。省くと `REMOTE_HEAD`。 */
  remoteHead?: string | null;
  /** 着手のコミットが、先頭の祖先か。省くと、祖先。 */
  isAncestor?: boolean;
  /**
   * 既定のブランチの先頭と PR のブランチの先頭の、共通の祖先。省くと、着手のコミット(取り込みがない)。
   * undefined なら、ちょうど1つに決まらない。Error なら、git が失敗する。
   */
  mergeBase?: string | undefined | Error;
  /** ファクトリーが最後に push したコミット。省くと、`REMOTE_HEAD`。 */
  lastPushed?: string | null;
  /** 着手のコミットが、PR の基点にする共通の祖先の祖先か。省くと、祖先。偽なら、既定のブランチが巻き戻されている。 */
  startBeforeTarget?: boolean;
  /** この PR の修正の実行が、これまでに記録した、既定のブランチの先頭。省くと、`MERGED`だけ。 */
  recordedTips?: readonly string[];
  /** 範囲の起点が、エージェントの作業の後の HEAD の祖先か。省くと、祖先。 */
  baseIsAncestor?: boolean;
  /** 準備で worktree を揃えるときに投げる例外。 */
  restoreError?: Error;
  /** worktree の登録を消すときに投げる例外。 */
  removeError?: Error;
  /** 失敗の後に、worktree を揃え直すときに投げる例外。 */
  restoreAfterFailureError?: Error;
  writePatchError?: Error;
  request?: ChangeRequest | null;
  config?: RepoConfig;
  outcomes?: readonly AgentOutcome[];
  /** コマンドごとの結果の並び。省くと、いつも通る。 */
  commandResults?: Readonly<Record<string, readonly boolean[]>>;
  commits?: readonly (readonly { sha: string; message: string }[])[];
  clean?: boolean;
  /** 範囲の起点から先頭までの差分。省くと、変更なし。 */
  addedChanges?: readonly TreeChange[];
  /** コミットごとの、シンボリックリンクのパス。省くと、リンクなし。 */
  links?: Readonly<Record<string, readonly string[]>>;
  /** 着手のコミットから先頭までの差分。省くと、`addedChanges`。 */
  prChanges?: readonly TreeChange[];
  prStatus?: PullRequestStatus | undefined;
  push?: { ok: boolean; detail: string };
  leakScan?: LeakScanResult<CommitLeakFinding>;
  pushTarget?: PushTargetOutcome;
  rewrite?: { ok: boolean; detail: string };
  worktreeExists?: boolean;
  /** この手順の途中で、利用者が止めたことにする。 */
  stopDuring?: "agent";
  /** エージェントの起動で投げる例外。 */
  agentError?: Error;
  /**
   * ブランチの先頭を読むたびに返す SHA。尽きたら最後の値を返し続ける。undefined は、ブランチがない。
   * コミットの並び(`commits`)とは別に決める。省くと、次に読むコミットの並びの最後。
   */
  branchHeads?: readonly (string | undefined)[];
  /**
   * 答えを頼むたびに、エージェントが返す答え。undefined は、決まった形でない答え。
   * 尽きたら最後の値を返し続ける。省くと、最初の依頼の中身を「直した」と答える。
   */
  replies?: readonly (readonly EntryReplyDraft[] | undefined)[];
};

function fix(entry: number): EntryReplyDraft {
  return { entry, kind: "fix", body: "Renamed the helper." };
}

// 省いたときの答え。
const FIXED: readonly EntryReplyDraft[] = [
  { entry: 1, kind: "fix", body: "Renamed the helper." },
];

// 答えを頼む呼び出し1回の時間。
const REPLY_DURATION_MS = 10_000;

// 答えを頼む呼び出しの、結果の形。作業の呼び出しの結果の形(null)と見分ける。
const REPLIES_SCHEMA = "replies-schema";

// 答えを頼んだときに、エージェントが返す結果の印。`parse` が、印を見て、その回の答えを返す。
const REPLIES_VALUE = "replies-value";

function setUp(options: Options = {}) {
  const run = options.run ?? REVISION;
  const updates: RunChanges[] = [];
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const requests: AgentRequest[] = [];
  const commands: string[] = [];
  const restores: [string, string, string][] = [];
  const patches: [string, string, string][] = [];
  const removed: string[] = [];
  const scheduledCleanups: unknown[] = [];
  const pushes: string[] = [];
  // 答えの頼み、答えの保存、push が起きた順。
  const order: string[] = [];
  const syncs: string[] = [];
  const productReads: [string, string][] = [];
  const syncedBranches: (string | undefined)[] = [];
  const sinceBase: [string, string][] = [];
  const mergeBases: [string, string][] = [];
  // 記録した先頭を引いた、PR を作った実行の ID。
  const tipReads: string[] = [];
  const configReads: string[] = [];
  const stageReads: string[] = [];
  const diffs: [string, string][] = [];
  const leakScans: LeakScanInput[] = [];
  const rewritten: { number: number; body: string }[] = [];
  const control = createRunControl();
  const nextOutcome = sequence(options.outcomes ?? [], completed());
  const nextReplies = sequence(
    (options.replies ?? [FIXED]).map((drafts) => ({ drafts })),
    { drafts: FIXED },
  );
  // 今の答えの頼みに、エージェントが返した答え。
  let currentReplies: readonly EntryReplyDraft[] | undefined;
  const recordedReplies: { replies: readonly EntryReply[]; at: Date }[] = [];
  const commandResults = new Map(
    Object.entries(options.commandResults ?? {}).map(([command, results]) => [
      command,
      sequence(results, true),
    ]),
  );
  // `commitsBetween` が呼ばれるたびに、次の並びを返す。尽きたら最後の並びを返し続ける。
  const commitStates = options.commits ?? [];
  let commitCalls = 0;
  const commitsNow = (): readonly { sha: string; message: string }[] =>
    commitStates[Math.min(commitCalls, commitStates.length - 1)] ?? [
      NEW_COMMIT_SIGNED,
    ];
  const nextBranchHead =
    options.branchHeads === undefined
      ? undefined
      : sequence<string | undefined>(options.branchHeads, undefined);
  const itemStatus = options.itemStatus ?? "running";
  const { deps: base } = fakeContext(NOW);
  const git: GitWorkspace = {
    ...NO_GIT,
    sync: async (fullName, branch) => {
      syncs.push(fullName);
      syncedBranches.push(branch);
      const head =
        options.remoteHead === null
          ? undefined
          : (options.remoteHead ?? REMOTE_HEAD);
      return (
        options.sync ?? {
          ok: true,
          defaultBranch: "trunk",
          sha: "e".repeat(40),
          ...(head === undefined ? {} : { branchHead: head }),
        }
      );
    },
    isAncestor: async (_fullName, ancestor, descendant) =>
      descendant === MERGED || descendant === TARGET
        ? (options.startBeforeTarget ?? true)
        : ancestor === START
          ? (options.isAncestor ?? true)
          : (options.baseIsAncestor ?? true),
    readFile: async (_fullName, sha) => {
      configReads.push(sha);
      return "config";
    },
    mergeBase: async (_fullName, first, second) => {
      mergeBases.push([first, second]);
      const found = "mergeBase" in options ? options.mergeBase : START;
      if (found instanceof Error) throw found;
      return found;
    },
    restoreWorktree: async (_fullName, path, branch, sha) => {
      restores.push([path, branch, sha]);
      const failing =
        restores.length === 1
          ? options.restoreError
          : options.restoreAfterFailureError;
      if (failing !== undefined) throw failing;
    },
    hasWorktree: async () => options.worktreeExists ?? true,
    removeWorktree: async (_fullName, path, branch) => {
      removed.push(`${path} ${branch}`);
      if (options.removeError !== undefined) throw options.removeError;
    },
    currentBranch: async () => BRANCH,
    commitsBetween: async (_fullName, base, head) => {
      sinceBase.push([base, head]);
      const commits = commitsNow();
      commitCalls += 1;
      return commits;
    },
    branchHead: async () =>
      nextBranchHead === undefined
        ? commitsNow().at(-1)?.sha
        : nextBranchHead(),
    isClean: async () => options.clean ?? true,
    changesSince: async (_fullName, from, to) => {
      diffs.push([from, to]);
      // 範囲の起点からの差分は、この実行が足した変更。PR の基点(着手のコミットか、取り込んだ後の基点)からの差分は、PR ぜんたいの変更。
      if (from === REMOTE_HEAD) return options.addedChanges ?? [];
      if (from === START || from === MERGED) {
        return options.prChanges ?? options.addedChanges ?? [];
      }
      throw new Error(
        `changesSince was asked from an unexpected commit: ${from}`,
      );
    },
    listSymlinks: async (_fullName, sha) =>
      (options.links?.[sha] ?? []).map((path) => ({ path })),
    writePatch: async (path, from, file) => {
      patches.push([path, from, file]);
      if (options.writePatchError !== undefined) throw options.writePatchError;
    },
  };
  const deps = {
    ...base,
    runs: {
      findById: (id: string) => (id === run.id ? run : undefined),
      update: (_id: string, changes: RunChanges) => {
        updates.push(changes);
        return true;
      },
      lastPushedSha: () =>
        options.lastPushed === undefined ? REMOTE_HEAD : options.lastPushed,
      targetShas: (originRunId: string) => {
        tipReads.push(originRunId);
        return options.recordedTips ?? [MERGED];
      },
    },
    workItems: {
      findById: () => ({ ...fakeContext(NOW).item, status: itemStatus }),
      setStatus: (
        _id: string,
        from: WorkItemStatus,
        to: WorkItemStatus,
        change: StatusChange,
      ) => {
        changes.push([from, to, change]);
        const written = from === itemStatus && to !== options.movedBefore;
        if (written && change.run !== undefined) updates.push(change.run);
        return written;
      },
    },
    git,
    commands: {
      run: async (_cwd: string, command: string) => {
        commands.push(command);
        return { ok: commandResults.get(command)?.() ?? true, output: "" };
      },
    },
    agent: {
      run: async (request: AgentRequest) => {
        requests.push(request);
        if (options.stopDuring === "agent") control.stop(run.id);
        if (options.agentError !== undefined) throw options.agentError;
        // 答えの頼みは、作業の結果の並びを使わない。
        if (request.jsonSchema === REPLIES_SCHEMA) {
          currentReplies = nextReplies().drafts;
          order.push("ask");
          return completed({
            durationMs: REPLY_DURATION_MS,
            structuredOutput:
              currentReplies === undefined ? undefined : REPLIES_VALUE,
          });
        }
        const outcome = nextOutcome();
        if (outcome.sessionId !== null) request.onInit(outcome.sessionId);
        return outcome;
      },
    },
    pullRequests: {
      push: async ({
        fullName,
        branch,
        sha,
      }: {
        fullName: string;
        branch: string;
        sha: string;
      }) => {
        pushes.push(`${fullName} ${branch} ${sha}`);
        order.push("push");
        return options.push ?? { ok: true, detail: "" };
      },
      // 修正の実行は、PR を作らず、探さない。
      create: async (): Promise<never> => {
        throw new Error("a revision run does not create a pull request");
      },
      findOpen: async (): Promise<never> => {
        throw new Error("a revision run does not look for a pull request");
      },
      rewriteBody: async ({
        number,
        rewrite,
      }: {
        number: number;
        rewrite: (body: string) => string;
      }) => {
        rewritten.push({ number, body: rewrite(PR_BODY) });
        return options.rewrite ?? { ok: true, detail: "" };
      },
      state: async (): Promise<PullRequestStatus | undefined> =>
        "prStatus" in options
          ? options.prStatus
          : { state: "open", mergeable: "mergeable", baseRefName: "main" },
    },
    changeRequests: {
      findByRunId: () =>
        options.request === null ? undefined : (options.request ?? REQUEST),
      recordReplies: (replies: readonly EntryReply[], at: Date) => {
        recordedReplies.push({ replies, at });
        order.push("record");
      },
    },
    entryReplies: {
      jsonSchema: REPLIES_SCHEMA,
      parse: (value: unknown) =>
        value === REPLIES_VALUE ? currentReplies : undefined,
    },
    leaks: {
      scan: async (input: LeakScanInput) => {
        leakScans.push(input);
        return options.leakScan ?? { kind: "clean" as const };
      },
      scanText: async (): Promise<never> => {
        throw new Error("a revision run writes no pull request text");
      },
    },
    checkPushTarget: async () =>
      options.pushTarget ?? { kind: "clear" as const },
    extensions: {
      write: async (runDir: string, merged: MergedExtensions) => ({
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
    clock: { now: () => NOW },
    control,
    ids: { generate: () => "nonce" },
    readProductStage: async (_git: unknown, fullName: string, sha: string) => {
      productReads.push([fullName, sha]);
      return {
        ok: true as const,
        stage: { ...EMPTY_STAGE, stage: "product" as const },
      };
    },
    readRepositoryStage: async (
      _git: unknown,
      _fullName: string,
      sha: string,
    ) => {
      stageReads.push(sha);
      return EMPTY_STAGE;
    },
    parseRepoConfig: (text: string | undefined) =>
      text === "config"
        ? { kind: "present" as const, config: options.config ?? CONFIG }
        : { kind: "missing" as const },
    cleanups: {
      schedule: (cleanup: unknown) => {
        scheduledCleanups.push(cleanup);
      },
      take: () => undefined,
    },
  };
  const runWorkItem = createRunWorkItem(deps);
  const latest = (): RunChanges =>
    updates.reduce<RunChanges>((all, update) => ({ ...all, ...update }), {});
  return {
    start: () => runWorkItem(run.id),
    updates,
    latest,
    changes,
    requests,
    commands,
    restores,
    patches,
    removed,
    scheduledCleanups,
    pushes,
    syncs,
    productReads,
    syncedBranches,
    sinceBase,
    mergeBases,
    tipReads,
    configReads,
    stageReads,
    diffs,
    leakScans,
    rewritten,
    control,
    recordedReplies,
    order,
  };
}

// 準備を終えて、公開の途中まで進んだ修正の実行。範囲の起点は決まっている。
const PUBLISHING: Run = {
  ...REVISION,
  phase: "publishing",
  baseSha: REMOTE_HEAD,
  sessionId: "session-9",
  costUsd: 1,
  activeMs: 60_000,
};

describe("a revision run", () => {
  describe("when everything passes", () => {
    test("puts the work item back in review as a pull request update", async () => {
      const world = setUp();

      await world.start();

      expect(world.changes).toMatchObject([
        [
          "running",
          "in_review",
          { at: NOW, actor: "factory", reason: "pr_updated", runId: "run-2" },
        ],
      ]);
    });

    test("writes the success of the run with the status in one change", async () => {
      const world = setUp();

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "succeeded",
        pushedSha: NEW_COMMIT,
        finishedAt: NOW,
      });
    });

    test("pushes the verified commit to the branch of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
    });

    test("rewrites only the factory record of the body of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).toStartWith(
        "人が書いた本文\n\n<details>",
      );
    });

    test("replaces the old record in the body", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).not.toContain("古い記録");
    });

    test("records the verified checks in the new record", async () => {
      const world = setUp();

      await world.start();

      expect(world.rewritten[0]?.body).toContain("`test`: 通った");
    });

    test("keeps the pull request that the run was copied from", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest()).not.toHaveProperty("prNumber");
    });

    test("asks the agent for the work, then for the replies, and not for any pull request text", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
        REPLIES_SCHEMA,
      ]);
    });

    test("starts a new agent session", async () => {
      const world = setUp({ run: { ...REVISION, sessionId: null } });

      await world.start();

      expect(world.requests[0]?.resumeSessionId).toBeNull();
    });

    test("asks for the change request, fenced as data", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain(
        "<change-request-nonce>\nRename the helper to findPosts.\n</change-request-nonce>",
      );
    });

    test("tells the agent where the commits of the pull request are", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.prompt).toContain(`git log ${START}..HEAD`);
    });

    test("works in the worktree of the run that created the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[0]?.cwd).toBe(WORKTREE);
    });

    test("reads the product extension at the commit copied from the run that created the pull request", async () => {
      const world = setUp({
        run: {
          ...REVISION,
          extensionRepository: "acme/blog-kit",
          extensionSha: "e".repeat(40),
        },
      });

      await world.start();

      expect(world.productReads).toEqual([["acme/blog-kit", "e".repeat(40)]]);
    });

    test("does not sync the extension repository again", async () => {
      const world = setUp({
        run: {
          ...REVISION,
          extensionRepository: "acme/blog-kit",
          extensionSha: "e".repeat(40),
        },
      });

      await world.start();

      expect(world.syncs).toEqual(["acme/blog"]);
    });

    test("reads no product extension for a pull request that started without one", async () => {
      const world = setUp();

      await world.start();

      expect(world.productReads).toEqual([]);
    });

    test("syncs the clone", async () => {
      const world = setUp();

      await world.start();

      expect(world.syncs).toEqual(["acme/blog"]);
    });

    test("asks the sync for the head of the branch of the pull request", async () => {
      const world = setUp();

      await world.start();

      expect(world.syncedBranches).toEqual([BRANCH]);
    });

    test("sets the worktree to the head of the branch on origin before any agent work", async () => {
      const world = setUp();

      await world.start();

      expect(world.restores[0]).toEqual([WORKTREE, BRANCH, REMOTE_HEAD]);
    });

    test("writes the head as the range base of the run", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().baseSha).toBe(REMOTE_HEAD);
    });

    test("writes the tip of the default branch that the sync read as the target of the run", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest().targetSha).toBe("e".repeat(40));
    });

    test("runs the setup commands again before the agent", async () => {
      const world = setUp();

      await world.start();

      expect(world.commands).toEqual(["bun install", "bun test"]);
    });

    test("verifies the commits from the range base to the head of the branch", async () => {
      const world = setUp();

      await world.start();

      expect(world.sinceBase[0]).toEqual([REMOTE_HEAD, NEW_COMMIT]);
    });

    test("scans the commits after the range base, reading the exclusions from the start commit", async () => {
      const world = setUp();

      await world.start();

      expect(world.leakScans).toMatchObject([
        {
          fullName: "acme/blog",
          from: REMOTE_HEAD,
          ignoreFrom: START,
          to: NEW_COMMIT,
        },
      ]);
    });

    test("flags the changes of the whole pull request", async () => {
      const world = setUp({
        prChanges: [fileChange("CLAUDE.md")],
        addedChanges: [],
      });

      await world.start();

      expect(world.rewritten[0]?.body).toContain("`CLAUDE.md`");
    });

    test("writes the cost and the time of the run itself, with the call for the replies", async () => {
      const world = setUp();

      await world.start();

      expect(world.latest()).toMatchObject({
        costUsd: 1,
        activeMs: 60_000 + REPLY_DURATION_MS,
      });
    });

    test("notes that the record could not be rewritten and still succeeds", async () => {
      const world = setUp({ rewrite: { ok: false, detail: "forbidden" } });

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "succeeded",
        pushedSha: NEW_COMMIT,
        finishedAt: NOW,
        failureDetail: "could not rewrite the factory record: forbidden",
      });
    });

    test("writes the success on the run alone when the work item moved", async () => {
      const world = setUp({ movedBefore: "in_review" });

      await world.start();

      expect(world.updates.at(-1)).toEqual({
        result: "succeeded",
        pushedSha: NEW_COMMIT,
        finishedAt: NOW,
        failureDetail: "work item moved before review",
      });
    });
  });

  describe("the reply to each entry", () => {
    test("asks for the replies in the session of the work, with no tool", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.expected.tools).toEqual([]);
    });

    test("asks for a reply to every entry of the request", async () => {
      const world = setUp();

      await world.start();

      expect(world.requests[1]?.prompt).toContain("修正依頼は 1 件あります。");
    });

    test("stores the reply on the entry that it answers", async () => {
      const world = setUp();

      await world.start();

      expect(world.recordedReplies).toEqual([
        {
          replies: [
            { entryId: "entry-1", kind: "fix", body: "Renamed the helper." },
          ],
          at: NOW,
        },
      ]);
    });

    test("asks and stores before the push", async () => {
      const world = setUp();

      await world.start();

      expect(world.order).toEqual(["ask", "record", "push"]);
    });

    test("asks again when the first answer is unusable", async () => {
      const world = setUp({ replies: [undefined, FIXED] });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).toEqual([
        null,
        REPLIES_SCHEMA,
        REPLIES_SCHEMA,
      ]);
    });

    test("marks every entry as fixed when no answer is usable and there are commits", async () => {
      const world = setUp({ replies: [undefined, undefined] });

      await world.start();

      expect(world.recordedReplies[0]?.replies).toEqual([
        {
          entryId: "entry-1",
          kind: "fix",
          body: FALLBACK_FIX_REPLY_BODY,
        },
      ]);
    });

    test("still pushes when no answer is usable and there are commits", async () => {
      const world = setUp({ replies: [undefined, undefined] });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });

    test("does not ask again when the entries already have their replies", async () => {
      const world = setUp({ run: PUBLISHING, request: REPLIED });

      await world.start();

      expect(world.requests.map((request) => request.jsonSchema)).not.toContain(
        REPLIES_SCHEMA,
      );
    });

    test("does not ask when the verification keeps failing", async () => {
      const world = setUp({ commandResults: { "bun test": [false] } });

      await world.start();

      expect(world.recordedReplies).toEqual([]);
    });

    test("keeps the replies when the leak scan stops the run", async () => {
      const world = setUp({
        leakScan: {
          kind: "found",
          findings: [
            {
              kind: "file",
              rule: "r",
              file: "a.ts",
              line: 1,
              commit: NEW_COMMIT,
            },
          ],
        },
      });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });

    test("keeps the replies when the push is refused", async () => {
      const world = setUp({ push: { ok: false, detail: "rejected" } });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });
  });

  describe("when the agent adds no commit", () => {
    // 作業ツリーが手つかずで、ブランチの先頭が範囲の起点のまま。
    const UNTOUCHED: Options = { commits: [[]], branchHeads: [REMOTE_HEAD] };
    const answer = (entry: number): EntryReplyDraft => ({
      entry,
      kind: "answer",
      body: "It is named so on purpose.",
    });
    const decline = (entry: number): EntryReplyDraft => ({
      entry,
      kind: "decline",
      body: "That is out of scope.",
    });

    test("puts the work item back in review as answered when every reply is an answer", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.changes).toMatchObject([
        [
          "running",
          "in_review",
          {
            at: NOW,
            actor: "factory",
            reason: "request_answered",
            runId: "run-2",
          },
        ],
      ]);
    });

    test("writes the success of the run with the status in one change", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "succeeded",
        finishedAt: NOW,
      });
    });

    test("puts the work item back in review as declined when a reply is a decline", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[decline(1)]] });

      await world.start();

      expect(world.changes[0]?.[2].reason).toBe("request_declined");
    });

    test("is declined when a decline sits among answers", async () => {
      const world = setUp({
        ...UNTOUCHED,
        request: TWO_ENTRIES,
        replies: [[answer(1), decline(2)]],
      });

      await world.start();

      expect(world.changes[0]?.[2].reason).toBe("request_declined");
    });

    test("stores the replies", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.recordedReplies[0]?.replies).toEqual([
        {
          entryId: "entry-1",
          kind: "answer",
          body: "It is named so on purpose.",
        },
      ]);
    });

    test("pushes nothing and rewrites nothing", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect([world.pushes, world.rewritten]).toEqual([[], []]);
    });

    test("runs no check and no leak scan", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect([world.commands, world.leakScans]).toEqual([["bun install"], []]);
    });

    test("stops at the verifying phase and never enters the publishing phase", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.latest().phase).toBe("verifying");
    });

    test("keeps the worktree and writes no patch", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[answer(1)]] });

      await world.start();

      expect(world.patches).toEqual([]);
    });

    test("writes the success on the run alone when the work item moved", async () => {
      const world = setUp({
        ...UNTOUCHED,
        replies: [[answer(1)]],
        movedBefore: "in_review",
      });

      await world.start();

      expect(world.updates.at(-1)).toEqual({
        result: "succeeded",
        finishedAt: NOW,
        failureDetail: "work item moved before review",
      });
    });

    test("fails with no_commits when the reply says that it fixed something", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[fix(1)]] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("fails with no_commits when one of the replies says that it fixed something", async () => {
      const world = setUp({
        ...UNTOUCHED,
        request: TWO_ENTRIES,
        replies: [[decline(1), fix(2)]],
      });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("keeps the replies when it fails for a fix without a commit", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[fix(1)]] });

      await world.start();

      expect(world.recordedReplies).toHaveLength(1);
    });

    test("saves the patch and puts the work item back in review when it fails", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [[fix(1)]] });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "in_review", { reason: "no_commits" }],
      ]);
    });

    test("fails with no_commits and stores nothing when no answer is usable", async () => {
      const world = setUp({ ...UNTOUCHED, replies: [undefined, undefined] });

      await world.start();

      expect([world.latest().failureKind, world.recordedReplies]).toEqual([
        "no_commits",
        [],
      ]);
    });

    test("fails with no_commits without asking when the worktree has uncommitted changes", async () => {
      const world = setUp({ ...UNTOUCHED, clean: false });

      await world.start();

      expect([
        world.latest().failureKind,
        world.requests.map((request) => request.jsonSchema),
      ]).toEqual(["no_commits", [null]]);
    });

    test("fails with no_commits without asking when the branch is not at the range base", async () => {
      const world = setUp({ ...UNTOUCHED, branchHeads: ["f".repeat(40)] });

      await world.start();

      expect([
        world.latest().failureKind,
        world.requests.map((request) => request.jsonSchema),
      ]).toEqual(["no_commits", [null]]);
    });

    test("fails with no_commits without asking when the branch cannot be read", async () => {
      const world = setUp({ ...UNTOUCHED, branchHeads: [undefined] });

      await world.start();

      expect(world.latest().failureKind).toBe("no_commits");
    });

    test("does not ask again after a pause when the replies are stored", async () => {
      const world = setUp({
        ...UNTOUCHED,
        run: PUBLISHING,
        request: ANSWERED,
      });

      await world.start();

      expect([
        world.requests,
        world.changes.map((change) => change[2].reason),
      ]).toEqual([[], ["request_answered"]]);
    });
  });

  describe("when the agent rewrote the history of the branch", () => {
    test("fails with a checks failure", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "checks_failed",
      });
    });

    test("does not run the checks", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.commands).toEqual(["bun install"]);
    });

    test("asks the agent to put its work on top of the range base", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.requests[1]?.prompt).toContain(
        `the history of the branch ${BRANCH} was rewritten`,
      );
    });

    test("says which commit is missing from the history in the failure", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.latest().failureDetail).toContain(REMOTE_HEAD.slice(0, 7));
    });

    test("pushes nothing", async () => {
      const world = setUp({ baseIsAncestor: false });

      await world.start();

      expect(world.pushes).toEqual([]);
    });
  });

  describe("the hold before the push", () => {
    test("pauses the run and the work item when the added commits change a CI file", async () => {
      const world = setUp({
        addedChanges: [fileChange(".github/workflows/ci.yml")],
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "paused", { reason: "ci_files_changed", runId: "run-2" }],
      ]);
    });

    test("pushes nothing while held", async () => {
      const world = setUp({
        addedChanges: [fileChange(".github/workflows/ci.yml")],
      });

      await world.start();

      expect(world.pushes).toEqual([]);
    });

    test("does not hold for a CI file that the pull request changed before the range base", async () => {
      const world = setUp({
        prChanges: [fileChange(".github/workflows/ci.yml")],
        addedChanges: [],
      });

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
    });

    test("holds a change of any file when the pull request added a CI link before the range base", async () => {
      const world = setUp({
        links: { [REMOTE_HEAD]: ["x/action.yml"] },
        addedChanges: [fileChange("src/impl.yml")],
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "paused", { reason: "ci_files_changed", runId: "run-2" }],
      ]);
    });

    test("does not hold the same change when the pull request has no CI link", async () => {
      const world = setUp({ addedChanges: [fileChange("src/impl.yml")] });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });

    test("compares the added commits from the range base", async () => {
      const world = setUp();

      await world.start();

      expect(world.diffs).toEqual([
        [START, NEW_COMMIT],
        [REMOTE_HEAD, NEW_COMMIT],
      ]);
    });

    test("reads the added commits once when the range base is the start commit", async () => {
      const world = setUp({ remoteHead: START });

      await world.start();

      expect(world.diffs).toEqual([[START, NEW_COMMIT]]);
    });

    test("does not hold for an allowed workflow change", async () => {
      const world = setUp({
        addedChanges: [fileChange(".github/workflows/ci.yml")],
        config: { ...CONFIG, workflowChanges: "allow" },
      });

      await world.start();

      expect(world.pushes).toHaveLength(1);
    });
  });

  describe("when it cannot finish", () => {
    // 失敗の種類と、作業項目が確認待ちへ戻ること、作業のフォルダを残すこと。
    test.each<[string, Options, string]>([
      [
        "the branch is gone from origin",
        { remoteHead: null },
        "branch_diverged",
      ],
      [
        "the start commit is not in the branch",
        { isAncestor: false },
        "branch_diverged",
      ],
      [
        "the clone cannot be synced",
        { sync: { ok: false, detail: "offline" } },
        "setup_failed",
      ],
      [
        "the worktree cannot be set",
        { restoreError: new Error("locked") },
        "setup_failed",
      ],
      [
        "a setup command fails",
        { commandResults: { "bun install": [false] } },
        "setup_failed",
      ],
      ["the agent makes no commit", { commits: [[]] }, "no_commits"],
      [
        "the checks keep failing",
        { commandResults: { "bun test": [false, false, false] } },
        "checks_failed",
      ],
      [
        "the budget runs out",
        { outcomes: [stopped("budget_exceeded")] },
        "budget_exceeded",
      ],
      [
        "the time runs out",
        { outcomes: [stopped("timed_out")] },
        "time_exceeded",
      ],
      ["the agent fails", { outcomes: [stopped("error")] }, "agent_error"],
      ["the agent throws", { agentError: new Error("boom") }, "agent_error"],
      ["the change request is missing", { request: null }, "agent_error"],
      [
        "a secret is found",
        {
          leakScan: {
            kind: "found",
            findings: [
              {
                kind: "file",
                rule: "r",
                file: "a.ts",
                line: 1,
                commit: NEW_COMMIT,
              },
            ],
          },
        },
        "leak_found",
      ],
      [
        "the scan cannot finish",
        { leakScan: { kind: "failed", detail: "gitleaks is missing" } },
        "leak_scan_failed",
      ],
      [
        "the push target is wrong",
        { pushTarget: { kind: "blocked", detail: "another repository" } },
        "publish_failed",
      ],
      [
        "the push is rejected",
        { push: { ok: false, detail: "rejected" } },
        "publish_failed",
      ],
      [
        "the pull request is merged",
        { prStatus: { state: "merged" } },
        "publish_failed",
      ],
      [
        "the pull request is closed",
        { prStatus: { state: "closed" } },
        "publish_failed",
      ],
      [
        "the pull request cannot be read",
        { prStatus: undefined },
        "publish_failed",
      ],
      [
        "the branch moved after verification",
        { branchHeads: [NEW_COMMIT, "9".repeat(40)] },
        "publish_failed",
      ],
      [
        "the worktree has uncommitted changes after verification",
        { clean: false },
        "checks_failed",
      ],
    ])("fails with the right kind when %s", async (_case, options, kind) => {
      const world = setUp(options);

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: kind,
      });
    });

    test.each<[string, Options]>([
      ["the branch is gone from origin", { remoteHead: null }],
      ["the agent makes no commit", { commits: [[]] }],
      ["the push is rejected", { push: { ok: false, detail: "rejected" } }],
      ["the pull request is closed", { prStatus: { state: "closed" } }],
      ["the budget runs out", { outcomes: [stopped("budget_exceeded")] }],
    ])(
      "returns the work item to review, not to failed, when %s",
      async (_case, options) => {
        const world = setUp(options);

        await world.start();

        expect(world.changes.map(([from, to]) => [from, to])).toEqual([
          ["running", "in_review"],
        ]);
      },
    );

    test("records the failure kind as the reason of the move to review", async () => {
      const world = setUp({ remoteHead: null });

      await world.start();

      expect(world.changes).toMatchObject([
        [
          "running",
          "in_review",
          {
            at: NOW,
            actor: "factory",
            reason: "branch_diverged",
            runId: "run-2",
          },
        ],
      ]);
    });

    test("writes the failure of the run with the status in one change", async () => {
      const world = setUp({ remoteHead: null });

      await world.start();

      expect(world.changes[0]?.[2].run).toEqual({
        result: "failed",
        failureKind: "branch_diverged",
        failureDetail: `the branch ${BRANCH} is gone from origin`,
        failedCheck: null,
        finishedAt: NOW,
      });
    });

    test("says which commit the branch holds when the start commit is not in it", async () => {
      const world = setUp({ isAncestor: false });

      await world.start();

      expect(world.latest().failureDetail).toContain(REMOTE_HEAD);
    });

    test("does not wake the agent when the branch diverged", async () => {
      const world = setUp({ isAncestor: false });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("does not touch the worktree when the branch diverged", async () => {
      const world = setUp({ remoteHead: null });

      await world.start();

      expect([world.restores, world.patches]).toEqual([[], []]);
    });

    test("saves the patch from the range base into the folder of the run", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.patches).toEqual([
        [WORKTREE, REMOTE_HEAD, "/data/runs/run-2/changes.patch"],
      ]);
    });

    test("sets the worktree back to the range base after the patch", async () => {
      const world = setUp({ commits: [[]] });

      await world.start();

      expect(world.restores.at(-1)).toEqual([WORKTREE, BRANCH, REMOTE_HEAD]);
    });

    test("keeps the worktree and the local branch", async () => {
      const world = setUp({ push: { ok: false, detail: "rejected" } });

      await world.start();

      expect(world.removed).toEqual([]);
    });

    test("keeps the failure detail of the push", async () => {
      const world = setUp({ push: { ok: false, detail: "rejected" } });

      await world.start();

      expect(world.latest().failureDetail).toBe("rejected");
    });

    test("does not set the worktree back when the patch cannot be saved", async () => {
      const world = setUp({
        commits: [[]],
        writePatchError: new Error("disk full"),
      });

      await world.start();

      expect(world.restores).toHaveLength(1);
    });

    test("notes that the patch could not be saved", async () => {
      const world = setUp({
        commits: [[]],
        writePatchError: new Error("disk full"),
      });

      await world.start();

      expect(world.latest().failureDetail).toContain(
        "cleanup failed: Error: disk full",
      );
    });

    test("still returns the work item to review when the worktree cannot be set back", async () => {
      const world = setUp({
        commits: [[]],
        restoreAfterFailureError: new Error("locked"),
      });

      await world.start();

      expect(world.changes.map(([, to]) => to)).toEqual(["in_review"]);
    });

    test("notes that the worktree could not be set back", async () => {
      const world = setUp({
        commits: [[]],
        restoreAfterFailureError: new Error("locked"),
      });

      await world.start();

      expect(world.latest().failureDetail).toContain(
        "cleanup failed: Error: locked",
      );
    });

    test("writes the failure on the run alone when the work item moved", async () => {
      const world = setUp({ remoteHead: null, movedBefore: "in_review" });

      await world.start();

      expect(world.updates.at(-1)).toMatchObject({
        result: "failed",
        failureKind: "branch_diverged",
      });
    });

    test("keeps the name of the failed check", async () => {
      const world = setUp({
        commandResults: { "bun test": [false, false, false] },
      });

      await world.start();

      expect(world.latest().failedCheck).toBe("test");
    });
  });

  describe("a request that holds only GitHub comments", () => {
    test.each<[string, string | null]>([
      ["someone else pushed", "9".repeat(40)],
      ["the factory has no record of its push", null],
    ])(
      "fails before the setup when %s after the factory pushed last",
      async (_case, lastPushed) => {
        const world = setUp({ request: GITHUB_ONLY, lastPushed });

        await world.start();

        expect(world.latest()).toMatchObject({
          result: "failed",
          failureKind: "head_changed",
        });
      },
    );

    test("does not run the setup commands when the head is not the pushed commit", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.commands).toEqual([]);
    });

    test("does not call the agent when the head is not the pushed commit", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("does not touch the worktree when the head is not the pushed commit", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.restores).toEqual([]);
    });

    test("puts the work item back in review with the reason of the failure", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: null });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "in_review", { reason: "head_changed", runId: "run-2" }],
      ]);
    });

    test("says which commits it compared", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: "9".repeat(40) });

      await world.start();

      expect(world.latest().failureDetail).toContain("9".repeat(40));
    });

    test("goes on when the head is the commit that the factory pushed last", async () => {
      const world = setUp({ request: GITHUB_ONLY, lastPushed: REMOTE_HEAD });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });

    test("goes on when the request also holds a typed entry, whatever the head is", async () => {
      const mixed: ChangeRequest = {
        ...GITHUB_ONLY,
        entries: [...REQUEST.entries, ...GITHUB_ONLY.entries],
      };
      const world = setUp({ request: mixed, lastPushed: null });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });
  });

  describe("a request that asks to resolve the conflict", () => {
    const CONFLICT: ChangeRequest = {
      ...REQUEST,
      entries: [
        {
          id: "entry-1",
          kind: "conflict",
          github: null,
          body: CONFLICT_ENTRY_BODY,
          reply: null,
        },
      ],
    };

    test("goes on whatever the head is, as a request that a human made now", async () => {
      const world = setUp({ request: CONFLICT, lastPushed: null });

      await world.start();

      expect(world.latest()).toMatchObject({ result: "succeeded" });
    });
  });

  describe("a run that lost the pull request it revises", () => {
    test.each<[string, Partial<Run>]>([
      ["start commit", { startSha: null }],
      ["pull request number", { prNumber: null }],
    ])("fails when it has no %s", async (_case, overrides) => {
      const world = setUp({ run: { ...REVISION, ...overrides } });

      await world.start();

      expect(world.latest()).toMatchObject({
        result: "failed",
        failureKind: "agent_error",
      });
    });

    test("fails when the pull request number is missing at the publish step", async () => {
      const world = setUp({ run: { ...PUBLISHING, prNumber: null } });

      await world.start();

      expect(world.latest().failureKind).toBe("agent_error");
    });
  });

  describe("at the usage limit", () => {
    test("pauses the item and the run like any other run, and does not return to review", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited", REJECTED)] });

      await world.start();

      expect(world.changes).toEqual([
        [
          "running",
          "paused",
          {
            at: NOW,
            actor: "factory",
            reason: "usage_limit",
            runId: "run-2",
            run: {
              result: "paused",
              pauseReason: "usage_limit",
              pausedAt: NOW,
              resumeAt: RESETS_AT,
              resumeRequestedAt: null,
            },
          },
        ],
      ]);
    });

    test("keeps the worktree and the branch of the run that created the pull request", async () => {
      const world = setUp({ outcomes: [stopped("usage_limited", REJECTED)] });

      await world.start();

      // 片付けの予定を足すと、この組み立ての `cleanups.schedule` が投げて、実行が失敗になる。
      expect([world.removed, world.patches, world.latest().result]).toEqual([
        [],
        [],
        "paused",
      ]);
    });
  });

  describe("when a person stops it", () => {
    test("writes nothing", async () => {
      const world = setUp({ stopDuring: "agent" });

      await world.start();

      expect([world.changes, world.pushes]).toEqual([[], []]);
    });
  });

  describe("when it continues after a stop", () => {
    test("does not prepare again, and reads the range base from the run", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect(world.sinceBase[0]).toEqual([REMOTE_HEAD, NEW_COMMIT]);
    });

    test("does not sync the clone or run the setup commands again", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect([world.syncs, world.commands]).toEqual([[], ["bun test"]]);
    });

    test("does not wake the agent after the work was done", async () => {
      const world = setUp({ run: PUBLISHING, request: REPLIED });

      await world.start();

      expect(world.requests).toEqual([]);
    });

    test("uses the worktree of the run that created the pull request", async () => {
      const world = setUp({ run: PUBLISHING });

      await world.start();

      expect(world.pushes).toEqual([`acme/blog ${BRANCH} ${NEW_COMMIT}`]);
    });

    test("fails when the worktree is gone, and keeps the branch", async () => {
      const world = setUp({ run: PUBLISHING, worktreeExists: false });

      await world.start();

      expect([world.latest().failureKind, world.removed]).toEqual([
        "worktree_missing",
        [`${WORKTREE} null`],
      ]);
    });

    test("schedules no cleanup when the registration of the gone worktree cannot be removed", async () => {
      // 修正の実行の ID には、片付ける worktree がない。PR を作った実行の片付けが、請け負う。
      const world = setUp({
        run: PUBLISHING,
        worktreeExists: false,
        removeError: new Error("locked"),
      });

      await world.start();

      expect(world.scheduledCleanups).toEqual([]);
    });

    test("still reports the failed cleanup in the detail of the run", async () => {
      const world = setUp({
        run: PUBLISHING,
        worktreeExists: false,
        removeError: new Error("locked"),
      });

      await world.start();

      expect(world.latest().failureDetail).toContain(
        "cleanup failed: Error: locked",
      );
    });

    test("returns the work item to review when the worktree is gone", async () => {
      const world = setUp({ run: PUBLISHING, worktreeExists: false });

      await world.start();

      expect(world.changes.map(([from, to]) => [from, to])).toEqual([
        ["running", "in_review"],
      ]);
    });
  });

  describe("when the default branch was merged into the pull request branch", () => {
    // 取り込みの後の PR の基点を、準備でも再開でも、同じ入力から決める。
    const MERGED_RUN: Run = { ...PUBLISHING, targetSha: TARGET };

    test("asks for the merge base of the tip of the default branch and the head of the branch", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.mergeBases).toEqual([[TARGET, REMOTE_HEAD]]);
    });

    test("reads the config of the repository from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.configReads).toEqual([MERGED]);
    });

    test("reads the extension of the repository from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.stageReads).toEqual([MERGED]);
    });

    test("reads the exclusions of the leak scan from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.leakScans[0]?.ignoreFrom).toBe(MERGED);
    });

    test("flags the changes of the pull request from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.diffs).toEqual([
        [MERGED, NEW_COMMIT],
        [REMOTE_HEAD, NEW_COMMIT],
      ]);
    });

    test("reads the CI links of the merge base", async () => {
      const world = setUp({
        mergeBase: MERGED,
        links: { [MERGED]: ["x/action.yml"] },
        addedChanges: [fileChange("src/impl.yml")],
      });

      await world.start();

      expect(world.changes).toMatchObject([
        ["running", "paused", { reason: "ci_files_changed", runId: "run-2" }],
      ]);
    });

    test("tells the agent to read the commits of the pull request from the merge base", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.requests[0]?.prompt).toContain(`git log ${MERGED}..HEAD`);
    });

    test("still checks that the branch contains the start commit", async () => {
      const world = setUp({ mergeBase: MERGED, isAncestor: false });

      await world.start();

      expect(world.latest().failureKind).toBe("branch_diverged");
    });

    test("asks for the tips that the revision runs of the pull request recorded", async () => {
      const world = setUp({ mergeBase: MERGED });

      await world.start();

      expect(world.tipReads).toEqual(["run-1"]);
    });

    test("keeps the start commit when the merge base is a commit that no run recorded as the tip of the default branch", async () => {
      const world = setUp({ mergeBase: MERGED, recordedTips: [] });

      await world.start();

      expect(world.configReads).toEqual([START]);
    });

    test("reads the config from the tip that this run recorded itself, when no earlier run recorded it", async () => {
      const world = setUp({ mergeBase: TARGET, recordedTips: [] });

      await world.start();

      expect(world.configReads).toEqual([TARGET]);
    });

    test("keeps the start commit when the default branch was moved back before the start commit", async () => {
      const world = setUp({ mergeBase: MERGED, startBeforeTarget: false });

      await world.start();

      expect(world.configReads).toEqual([START]);
    });

    test("keeps the start commit when no single merge base exists", async () => {
      const world = setUp({ mergeBase: undefined });

      await world.start();

      expect(world.configReads).toEqual([START]);
    });

    test("fails the preparation when git cannot find the merge base", async () => {
      const world = setUp({ mergeBase: new Error("boom") });

      await world.start();

      expect([world.latest().failureKind, world.requests]).toEqual([
        "setup_failed",
        [],
      ]);
    });

    test("decides the merge base again from the stored tip when it continues after a stop", async () => {
      const world = setUp({ run: MERGED_RUN, mergeBase: MERGED });

      await world.start();

      expect([world.mergeBases, world.leakScans[0]?.ignoreFrom]).toEqual([
        [[TARGET, REMOTE_HEAD]],
        MERGED,
      ]);
    });

    test("keeps the start commit when it continues after a stop without a stored tip", async () => {
      const world = setUp({ run: PUBLISHING, mergeBase: MERGED });

      await world.start();

      expect([world.mergeBases, world.leakScans[0]?.ignoreFrom]).toEqual([
        [],
        START,
      ]);
    });

    test("keeps the start commit when it continues after a stop and the merge base is a commit that no run recorded", async () => {
      const world = setUp({
        run: MERGED_RUN,
        mergeBase: MERGED,
        recordedTips: [],
      });

      await world.start();

      expect(world.leakScans[0]?.ignoreFrom).toBe(START);
    });

    test("decides the same merge base when it continues after a stop as when it prepared", async () => {
      // 準備のときは、この実行の先頭が、まだ保存先にない。再開のときは、保存先にある。どちらも、同じ基点になる。
      const prepared = setUp({ mergeBase: TARGET, recordedTips: [] });
      const continued = setUp({
        run: MERGED_RUN,
        mergeBase: TARGET,
        recordedTips: [TARGET],
      });

      await prepared.start();
      await continued.start();

      expect([
        prepared.leakScans[0]?.ignoreFrom,
        continued.leakScans[0]?.ignoreFrom,
      ]).toEqual([TARGET, TARGET]);
    });

    test("keeps the start commit when it continues after a stop and no single merge base exists", async () => {
      const world = setUp({ run: MERGED_RUN, mergeBase: undefined });

      await world.start();

      expect(world.leakScans[0]?.ignoreFrom).toBe(START);
    });
  });
});
