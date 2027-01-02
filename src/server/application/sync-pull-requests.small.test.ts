import { describe, expect, test } from "bun:test";

import type {
  BranchCommit,
  PullRequestCommits,
} from "@/server/application/ports/git-workspace";
import type {
  PullRequestMergeable,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type {
  InReviewRun,
  RevisingRun,
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import type { CiProgress } from "@/server/domain/commit-checks";
import {
  COMMIT_TRAILER,
  UNRECORDED_COMMIT_TRAILER,
} from "@/server/domain/commit-signature";
import type { WorkItemStatus } from "@/server/domain/work-item";

type PullRequestState = PullRequestStatus["state"];

const NOW = new Date("2026-12-03T09:00:00.000Z");
const SYNCED_AT = new Date("2026-12-04T09:00:00.000Z");

function run(
  id: string,
  workItemId: string,
  prNumber: number | null,
): InReviewRun {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: NOW,
    startSha: "a".repeat(40),
    phase: "publishing",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: NOW,
    activeMs: 1000,
    costUsd: 1,
    sessionId: "session-1",
    prNumber,
    prUrl:
      prNumber === null ? null : `https://github.com/acme/web/pull/${prNumber}`,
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
    workItemKind: "feature",
  };
}

// 初期設定のタスクの、確認待ちの実行。
function setupRun(
  id: string,
  workItemId: string,
  prNumber: number,
): InReviewRun {
  return { ...run(id, workItemId, prNumber), workItemKind: "setup" };
}

// 修正の実行。PR を作った実行(`origin`)から、リポジトリ、ブランチ、着手のコミット、PR を写している。
function revision(
  id: string,
  origin: InReviewRun,
  result: "running" | "paused" = "running",
): RevisingRun {
  return {
    ...origin,
    id,
    attempt: 2,
    phase: "implementing",
    result,
    finishedAt: null,
    prNumber: origin.prNumber,
    originRunId: origin.id,
    baseSha: "d".repeat(40),
  };
}

const AGENT_COMMIT: BranchCommit = {
  sha: "b".repeat(40),
  parentCount: 1,
  message: `fix: add the shipping\n\n${COMMIT_TRAILER}`,
};
const HUMAN_COMMIT: BranchCommit = {
  sha: "c".repeat(40),
  parentCount: 1,
  message: "fix: tweak the copy",
};

type Options = {
  runs?: readonly InReviewRun[];
  /** 修正の実行が動いているタスクの、修正の実行。 */
  revising?: readonly RevisingRun[];
  /** 修正の実行を引いた結果。鍵は ID。PR を作った実行と、読み直した修正の実行。 */
  byId?: Readonly<Record<string, Run>>;
  /** 修正の実行の流れが、止められない区間(push の途中)にいるか。`after_turn` は、PR の参照を読んだ後に入る。 */
  critical?: boolean | "after_turn";
  /** 止めた後も、修正の実行の流れが動き続けているか。 */
  active?: boolean;
  /** PR の番号ごとの状態。ない番号は読めない。 */
  states?: Readonly<Record<number, PullRequestState>>;
  /** 問い合わせると、回数の上限に当たるリポジトリと、その前に読めた番号の数(先頭から)。 */
  rateLimited?: Readonly<Record<string, number>>;
  /** PR の状態を読むのにかかる時間(ミリ秒)。読むたびに、時刻をこれだけ進める。省くと進めない。 */
  readTakesMs?: number;
  /** マージされた PR の番号ごとの、マージのコミット。ない番号は読めない。 */
  mergeCommits?: Readonly<Record<number, string>>;
  /** 開いている PR の番号ごとの、衝突の有無。ない番号は衝突していない。 */
  mergeables?: Readonly<Record<number, PullRequestMergeable>>;
  /** 開いている PR の番号ごとの、先頭のコミット。ない番号は読めない(null)。 */
  heads?: Readonly<Record<number, string>>;
  /** 開いている PR の番号ごとの、先頭のコミットの CI の進み具合。ない番号は読めない。 */
  cis?: Readonly<Record<number, CiProgress>>;
  /** 取り込みの前から、衝突の印が付いている、PR を作った実行の ID。 */
  marked?: readonly string[];
  removeWorktree?: () => Promise<void>;
  /** タスクを完了にできたか。省くとできる。 */
  finished?: boolean;
  /** PR の参照を読んだ結果。`throw` なら例外を投げる。省くとエージェントのコミットだけ。 */
  read?: PullRequestCommits | "throw";
  /** タスクの実行の署名。省くと、記録のない実行が1つ。 */
  signatures?: readonly (string | null)[];
};

// マージされた PR だけが、読めたマージのコミットを持つ。
function mergeCommitOf(
  state: PullRequestState,
  number: number,
  mergeCommits: Readonly<Record<number, string>> = {},
): { mergeCommitSha?: string } {
  const sha = mergeCommits[number];
  return state === "merged" && sha !== undefined ? { mergeCommitSha: sha } : {};
}

// 偽の ports で取り込みを組み立て、呼び出しと書き込みを記録する。
// `calls` には、git の順番待ち、PR の参照の読み出し、状態の移し、worktree の片付けを、起きた順に残す。
function setUp(options: Options = {}) {
  const statuses: [string, WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const removed: string[] = [];
  const read: number[] = [];
  // まとめて読む問い合わせ。リポジトリと、番号の並び。
  const queries: [string, readonly number[]][] = [];
  const logs: string[] = [];
  // 問い合わせた時に、すでに状態を移したタスクの数。
  const finishedBeforeQuery: number[] = [];
  let now = SYNCED_AT;
  const errors: unknown[] = [];
  const scheduled: RunCleanup[] = [];
  const calls: string[] = [];
  const config: string[] = [];
  const stopped: string[] = [];
  const conflicts = createPullRequestConflicts();
  const backoff = createQueryBackoff();
  const ci = createPullRequestCi(() => now.getTime());
  for (const runId of options.marked ?? []) {
    conflicts.set(runId, true);
  }
  const recordedCi: unknown[] = [];
  const autoResolutions: [string, string | null, string | null, boolean][] = [];
  const reviewed: [string, string][] = [];
  const sync = createSyncPullRequests({
    recordCi: (origin, headSha, { ci: progress, ciFailed }) => {
      recordedCi.push([origin.id, headSha, progress, ciFailed]);
    },
    backoff,
    // レビューのタスクを終わらせる決めは、別のユースケースが持つ。ここでは、いつ、何を渡して呼ぶかだけを記録する。
    finishReviews: (origin, state) => {
      reviewed.push([origin.workItemId, state]);
    },
    conflicts,
    ci,
    // 並べる決めは、別のユースケースが持つ。ここでは、いつ、何を渡して呼ぶかだけを記録する。
    autoResolution: (origin, pullRequest) => {
      autoResolutions.push([
        origin.id,
        pullRequest.baseRefName,
        pullRequest.headSha,
        conflicts.has(origin.id),
      ]);
      return false;
    },
    runs: {
      listInReview: () => options.runs ?? [run("run-1", "item-1", 7)],
      listRevising: () => options.revising ?? [],
      findById: (id) => options.byId?.[id],
      listByWorkItem: (workItemId) =>
        (options.signatures ?? [COMMIT_TRAILER]).map(
          (commitSignature, index) => ({
            ...run(`run-${index}`, workItemId, 7),
            commitSignature,
          }),
        ),
    },
    control: {
      canStop: () =>
        options.critical !== true &&
        !(options.critical === "after_turn" && calls.includes("turn")),
      stop: (runId) => {
        calls.push("stop");
        stopped.push(runId);
      },
      isActive: () => options.active === true,
    },
    workItems: {
      finish: (id, from, to, change) => {
        calls.push("finish");
        statuses.push([id, from, to, change]);
        return options.finished ?? true;
      },
      setStatus: (id, from, to, change) => {
        calls.push("set status");
        statuses.push([id, from, to, change]);
        return options.finished ?? true;
      },
    },
    clock: { now: () => now },
    log: (message) => {
      logs.push(message);
    },
    pullRequests: {
      states: async (fullName, numbers) => {
        queries.push([fullName, numbers]);
        finishedBeforeQuery.push(statuses.length);
        now = new Date(now.getTime() + (options.readTakesMs ?? 0));
        read.push(...numbers);
        const readBeforeLimit = options.rateLimited?.[fullName];
        const states = new Map<number, PullRequestStatus>();
        for (const number of readBeforeLimit === undefined
          ? numbers
          : numbers.slice(0, readBeforeLimit)) {
          const state = options.states?.[number];
          if (state === undefined) continue;
          states.set(
            number,
            state === "open"
              ? {
                  state,
                  mergeable: options.mergeables?.[number] ?? "mergeable",
                  baseRefName: "main",
                  headSha: options.heads?.[number] ?? null,
                  approved: false,
                  autoMerge: false,
                  ...(options.cis?.[number] === undefined
                    ? {}
                    : { ci: options.cis[number] }),
                }
              : {
                  state,
                  ...mergeCommitOf(state, number, options.mergeCommits),
                },
          );
        }
        return { states, rateLimited: readBeforeLimit !== undefined };
      },
    },
    git: {
      pullRequestCommits: async (fullName, prNumber, from) => {
        calls.push(`commits ${fullName} #${prNumber} ${from}`);
        if (options.read === "throw") throw new Error("git crashed");
        return options.read ?? { ok: true, commits: [AGENT_COMMIT] };
      },
      removeWorktree:
        options.removeWorktree ??
        (async (fullName, path, branch) => {
          calls.push("remove");
          removed.push(`${fullName} ${path} ${branch}`);
        }),
    },
    gitTurn: async (task) => {
      calls.push("turn");
      return task();
    },
    cleanups: {
      schedule: (cleanup) => {
        scheduled.push(cleanup);
      },
    },
    configs: {
      forget: (repository) => {
        config.push(`forget ${repository}`);
      },
    },
    blocks: {
      clearConfig: (repository) => {
        config.push(`clear ${repository}`);
      },
    },
    onMayStart: () => {
      config.push("may start");
    },
    dirs: { runs: "/data/runs" },
    onError: (error) => {
      errors.push(error);
    },
  });
  return {
    sync,
    statuses,
    removed,
    read,
    queries,
    finishedBeforeQuery,
    logs,
    setNow: (at: Date) => {
      now = at;
    },
    errors,
    scheduled,
    calls,
    config,
    stopped,
    conflicts,
    ci,
    autoResolutions,
    recordedCi,
    backoff,
    reviewed,
  };
}

describe("createSyncPullRequests", () => {
  test.each([
    ["merged", "done", { run: { humanCommitCount: 0 } }],
    ["closed", "canceled", {}],
  ] satisfies [PullRequestState, WorkItemStatus, Partial<StatusChange>][])(
    "finishes the work item at the sync time when the pull request is %s",
    async (state, status, counted) => {
      const { sync, statuses } = setUp({ states: { 7: state } });

      await sync();

      expect(statuses).toEqual([
        [
          "item-1",
          "in_review",
          status,
          {
            at: SYNCED_AT,
            actor: "factory",
            reason: state === "merged" ? "pr_merged" : "pr_closed",
            runId: "run-1",
            withdrawRequests: true,
            ...counted,
          },
        ],
      ]);
    },
  );

  test("records the merge commit with the commit count when the pull request is merged", async () => {
    const { sync, statuses } = setUp({
      states: { 7: "merged" },
      mergeCommits: { 7: "e".repeat(40) },
    });

    await sync();

    expect(statuses[0]?.[3].run).toEqual({
      humanCommitCount: 0,
      mergeCommitSha: "e".repeat(40),
    });
  });

  test("records the merge commit even when the commits could not be counted", async () => {
    const { sync, statuses } = setUp({
      states: { 7: "merged" },
      mergeCommits: { 7: "e".repeat(40) },
      read: { ok: false, detail: "no ref" },
    });

    await sync();

    expect(statuses[0]?.[3].run).toEqual({ mergeCommitSha: "e".repeat(40) });
  });

  describe("the wait for the CI after the merge", () => {
    const SHA = "e".repeat(40);
    const MERGED = {
      states: { 7: "merged" },
      mergeCommits: { 7: SHA },
    } as const;

    test("moves an item of the implementation flow to the wait for the CI with the merge commit", async () => {
      const { sync, statuses } = setUp(MERGED);

      await sync();

      expect(statuses).toEqual([
        [
          "item-1",
          "in_review",
          "merge_checking",
          {
            at: SYNCED_AT,
            actor: "factory",
            reason: "pr_merged",
            runId: "run-1",
            run: { humanCommitCount: 0, mergeCommitSha: SHA },
            withdrawRequests: true,
          },
        ],
      ]);
    });

    test("does not finish the item", async () => {
      const { sync, calls } = setUp(MERGED);

      await sync();

      expect(calls).not.toContain("finish");
    });

    test("still removes the worktree", async () => {
      const { sync, removed } = setUp(MERGED);

      await sync();

      expect(removed).toHaveLength(1);
    });

    test("finishes the item at once when the merge commit could not be read", async () => {
      const { sync, statuses } = setUp({ states: { 7: "merged" } });

      await sync();

      expect(statuses[0]?.[2]).toBe("done");
    });

    test("finishes an item of the setup flow at once even with a merge commit", async () => {
      const { sync, statuses } = setUp({
        ...MERGED,
        runs: [setupRun("run-1", "item-1", 7)],
      });

      await sync();

      expect(statuses[0]?.[2]).toBe("done");
    });

    test("cancels the item when the pull request is closed", async () => {
      const { sync, statuses } = setUp({
        states: { 7: "closed" },
        mergeCommits: { 7: SHA },
      });

      await sync();

      expect(statuses[0]?.[2]).toBe("canceled");
    });

    test("leaves the worktree when the item could not be moved", async () => {
      const { sync, removed } = setUp({ ...MERGED, finished: false });

      await sync();

      expect(removed).toEqual([]);
    });
  });

  test("records no merge commit when the pull request is closed", async () => {
    const { sync, statuses } = setUp({
      states: { 7: "closed" },
      mergeCommits: { 7: "e".repeat(40) },
    });

    await sync();

    expect(statuses[0]?.[3].run).toBeUndefined();
  });

  test.each(["merged", "closed"] satisfies PullRequestState[])(
    "removes the worktree when the pull request is %s",
    async (state) => {
      const { sync, removed } = setUp({ states: { 7: state } });

      await sync();

      expect(removed).toEqual([
        "acme/web /data/runs/run-1/worktree feature/afk-run-1",
      ]);
    },
  );

  test.each([
    ["open", { 7: "open" }],
    ["unreadable", {}],
  ] satisfies [string, Record<number, PullRequestState>][])(
    "leaves the work item when the pull request is %s",
    async (_case, states) => {
      const { sync, statuses } = setUp({ states });

      await sync();

      expect(statuses).toEqual([]);
    },
  );

  test.each([
    ["open", { 7: "open" }],
    ["unreadable", {}],
  ] satisfies [string, Record<number, PullRequestState>][])(
    "keeps the worktree when the pull request is %s",
    async (_case, states) => {
      const { sync, removed } = setUp({ states });

      await sync();

      expect(removed).toEqual([]);
    },
  );

  test("reads only the latest run of each work item", async () => {
    const { sync, read } = setUp({
      runs: [
        run("run-3", "item-1", 9),
        run("run-2", "item-2", 8),
        run("run-1", "item-1", 7),
      ],
    });

    await sync();

    expect(read).toEqual([9, 8]);
  });

  test("skips a run without a pull request", async () => {
    const { sync, read } = setUp({ runs: [run("run-1", "item-1", null)] });

    await sync();

    expect(read).toEqual([]);
  });

  test("reports a worktree that cannot be removed", async () => {
    const failure = new Error("worktree is locked");
    const { sync, errors } = setUp({
      states: { 7: "merged" },
      removeWorktree: () => Promise.reject(failure),
    });

    await sync();

    expect(errors).toEqual([failure]);
  });

  test("schedules the cleanup of a worktree that cannot be removed", async () => {
    const { sync, scheduled } = setUp({
      states: { 7: "merged" },
      removeWorktree: () => Promise.reject(new Error("worktree is locked")),
    });

    await sync();

    expect(scheduled).toEqual([
      {
        runId: "run-1",
        repository: "acme/web",
        branch: "feature/afk-run-1",
        removeRunFolder: false,
        dueAtMs: SYNCED_AT.getTime(),
      },
    ]);
  });

  test("schedules nothing when the worktree is removed", async () => {
    const { sync, scheduled } = setUp({ states: { 7: "merged" } });

    await sync();

    expect(scheduled).toEqual([]);
  });

  test("goes on to the next run after a removal fails", async () => {
    const { sync, read } = setUp({
      runs: [run("run-2", "item-2", 8), run("run-1", "item-1", 7)],
      states: { 8: "merged" },
      removeWorktree: () => Promise.reject(new Error("worktree is locked")),
    });

    await sync();

    expect(read).toEqual([8, 7]);
  });

  test("records the human commits with the merge", async () => {
    const { sync, statuses } = setUp({
      states: { 7: "merged" },
      read: { ok: true, commits: [AGENT_COMMIT, HUMAN_COMMIT] },
    });

    await sync();

    expect(statuses[0]?.[3].run).toEqual({ humanCommitCount: 1 });
  });

  test("counts only the commits that have the signature of no run of the item", async () => {
    const { sync, statuses } = setUp({
      states: { 7: "merged" },
      signatures: ["By: the new setting", COMMIT_TRAILER, null],
      read: {
        ok: true,
        commits: [
          AGENT_COMMIT,
          { ...AGENT_COMMIT, message: "fix: a\n\nBy: the new setting" },
          {
            ...AGENT_COMMIT,
            message: `fix: before the record\n\n${UNRECORDED_COMMIT_TRAILER}`,
          },
          { ...AGENT_COMMIT, message: "fix: b\n\nBy: another setting" },
          HUMAN_COMMIT,
          { ...HUMAN_COMMIT, parentCount: 2 },
        ],
      },
    });

    await sync();

    expect(statuses[0]?.[3].run).toEqual({ humanCommitCount: 2 });
  });

  test("forgets the config of the repository and asks to start when a setup pull request is merged", async () => {
    const { sync, config } = setUp({
      runs: [setupRun("run-1", "item-1", 7)],
      states: { 7: "merged" },
    });

    await sync();

    expect(config).toEqual(["clear acme/web", "forget acme/web", "may start"]);
  });

  test.each(["merged", "closed"] satisfies PullRequestState[])(
    "hands the %s pull request to the finish of its review items",
    async (state) => {
      const { sync, reviewed } = setUp({ states: { 7: state } });

      await sync();

      expect(reviewed).toEqual([["item-1", state]]);
    },
  );

  test("leaves the review items alone when the pull request is open", async () => {
    const { sync, reviewed } = setUp({ states: { 7: "open" } });

    await sync();

    expect(reviewed).toEqual([]);
  });

  test("leaves the review items alone when the pull request cannot be read", async () => {
    const { sync, reviewed } = setUp({ states: {} });

    await sync();

    expect(reviewed).toEqual([]);
  });

  test("leaves the review items to the one that moved the item when the work item had already moved", async () => {
    const { sync, reviewed } = setUp({
      states: { 7: "closed" },
      finished: false,
    });

    await sync();

    expect(reviewed).toEqual([]);
  });

  test("does not hand the pull request over while a revision run cannot be stopped", async () => {
    const { sync, reviewed } = setUp({
      runs: [],
      revising: [revision("run-2", run("run-1", "item-1", 7))],
      byId: { "run-1": run("run-1", "item-1", 7) },
      critical: true,
      states: { 7: "closed" },
    });

    await sync();

    expect(reviewed).toEqual([]);
  });

  test("does not remove the worktree when the work item had already moved", async () => {
    const { sync, removed } = setUp({
      states: { 7: "merged" },
      finished: false,
    });

    await sync();

    expect(removed).toEqual([]);
  });

  test("does not schedule a cleanup when the work item had already moved and the removal would fail", async () => {
    const { sync, scheduled } = setUp({
      states: { 7: "merged" },
      finished: false,
      removeWorktree: async () => {
        throw new Error("locked");
      },
    });

    await sync();

    expect(scheduled).toEqual([]);
  });

  test("leaves the config alone when the work item had already moved", async () => {
    const { sync, config } = setUp({
      runs: [setupRun("run-1", "item-1", 7)],
      states: { 7: "merged" },
      finished: false,
    });

    await sync();

    expect(config).toEqual([]);
  });

  test("leaves the config alone when a setup pull request is closed without a merge", async () => {
    const { sync, config } = setUp({
      runs: [setupRun("run-1", "item-1", 7)],
      states: { 7: "closed" },
    });

    await sync();

    expect(config).toEqual([]);
  });

  test("leaves the config alone when an ordinary pull request is merged", async () => {
    const { sync, config } = setUp({ states: { 7: "merged" } });

    await sync();

    expect(config).toEqual([]);
  });

  test("reads the pull request from the start commit inside the git turn, before finishing and removing the worktree", async () => {
    const { sync, calls } = setUp({ states: { 7: "merged" } });

    await sync();

    expect(calls).toEqual([
      "turn",
      `commits acme/web #7 ${"a".repeat(40)}`,
      "finish",
      "remove",
    ]);
  });

  test("does not read a closed pull request", async () => {
    const { sync, calls } = setUp({ states: { 7: "closed" } });

    await sync();

    expect(calls).toEqual(["finish", "remove"]);
  });

  test.each<[string, Options]>([
    [
      "the pull request cannot be read",
      { read: { ok: false, detail: "offline" } },
    ],
    ["git throws", { read: "throw" }],
    [
      "the run has no start commit",
      { runs: [{ ...run("run-1", "item-1", 7), startSha: null }] },
    ],
  ])(
    "finishes the merge without a count when it cannot count (%s)",
    async (_case, options) => {
      const { sync, statuses } = setUp({
        ...options,
        states: { 7: "merged" },
      });

      await sync();

      expect(statuses[0]?.[3]).toEqual({
        at: SYNCED_AT,
        actor: "factory",
        reason: "pr_merged",
        runId: "run-1",
        withdrawRequests: true,
      });
    },
  );

  test.each<[string, Options, string]>([
    [
      "the pull request cannot be read",
      { read: { ok: false, detail: "offline" } },
      "Failed to read pull request #7 of run run-1: offline",
    ],
    ["git throws", { read: "throw" }, "git crashed"],
  ])("reports why it could not count (%s)", async (_case, options, message) => {
    const { sync, errors } = setUp({ ...options, states: { 7: "merged" } });

    await sync();

    expect(errors).toEqual([new Error(message)]);
  });

  describe("the result of the CI of an item in review", () => {
    test("is handed over with the head that was read", async () => {
      const { sync, recordedCi } = setUp({
        states: { 7: "open" },
        heads: { 7: "f".repeat(40) },
        cis: { 7: "finished" },
      });

      await sync();

      expect(recordedCi).toEqual([
        ["run-1", "f".repeat(40), "finished", undefined],
      ]);
    });

    test("is not read while the watch of the failed CI holds the queries back", async () => {
      const { sync, recordedCi, queries, backoff } = setUp({
        states: { 7: "open" },
        heads: { 7: "f".repeat(40) },
      });
      backoff.set(SYNCED_AT.getTime() + 1);

      await sync();

      expect(queries).toEqual([]);
      expect(recordedCi).toEqual([]);
    });
  });

  describe("the automatic resolution of an item in review", () => {
    test("is asked for after the pull request is marked as conflicting, in the same round", async () => {
      const { sync, autoResolutions } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "conflicting" },
        heads: { 7: "f".repeat(40) },
      });

      await sync();

      expect(autoResolutions).toEqual([
        ["run-1", "main", "f".repeat(40), true],
      ]);
    });

    test("is asked for after the mark is removed, so that it can see that nothing conflicts", async () => {
      const { sync, autoResolutions } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "mergeable" },
        marked: ["run-1"],
      });

      await sync();

      expect(autoResolutions).toEqual([["run-1", "main", null, false]]);
    });

    test("is asked for with the mark of an earlier round while GitHub has not computed the conflict", async () => {
      const { sync, autoResolutions } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "unknown" },
        marked: ["run-1"],
      });

      await sync();

      expect(autoResolutions.map((call) => call[3])).toEqual([true]);
    });

    test.each([
      ["merged", { 7: "merged" }],
      ["closed", { 7: "closed" }],
      ["unreadable", {}],
    ] satisfies [string, Record<number, PullRequestState>][])(
      "is not asked for when the pull request is %s",
      async (_case, states) => {
        const { sync, autoResolutions } = setUp({ states });

        await sync();

        expect(autoResolutions).toEqual([]);
      },
    );
  });

  describe("the CI of the head of an item in review", () => {
    const HEAD = "f".repeat(40);

    test("records the head and its CI", async () => {
      const { sync, ci } = setUp({
        states: { 7: "open" },
        heads: { 7: HEAD },
        cis: { 7: "finished" },
      });

      await sync();

      expect(ci.finishedHead("run-1")).toBe(HEAD);
    });

    test("keeps what it knew when it cannot read the CI", async () => {
      const { sync, ci } = setUp({ states: { 7: "open" }, heads: { 7: HEAD } });
      ci.set("run-1", HEAD, "finished");

      await sync();

      expect(ci.finishedHead("run-1")).toBe(HEAD);
    });

    test("forgets the CI of the old head when the head moved and it cannot read the CI", async () => {
      const { sync, ci } = setUp({
        states: { 7: "open" },
        heads: { 7: "e".repeat(40) },
      });
      ci.set("run-1", HEAD, "finished");

      await sync();

      expect(ci.finishedHead("run-1")).toBeUndefined();
    });

    test("does not record the CI of a head that it cannot read", async () => {
      const { sync, ci } = setUp({
        states: { 7: "open" },
        cis: { 7: "finished" },
      });

      await sync();

      expect(ci.finishedHead("run-1")).toBeUndefined();
    });

    // 修正が push した後、次の取り込みまでの間に、前の先頭の CI で、確かめられる PR に挙げないため。
    test("forgets the CI of an item while a revision run is running", async () => {
      const { sync, ci } = setUp({
        runs: [],
        revising: [revision("run-2", run("run-1", "item-1", 7))],
        byId: { "run-1": run("run-1", "item-1", 7) },
        states: { 7: "open" },
        heads: { 7: HEAD },
        cis: { 7: "finished" },
      });
      ci.set("run-1", HEAD, "finished");

      await sync();

      expect(ci.finishedHead("run-1")).toBeUndefined();
    });

    // 読む間に修正の実行が始まっても、その前に読んだ記録とするため。
    test("records the time when it chose the pull requests to read", async () => {
      const { sync, ci } = setUp({
        states: { 7: "open" },
        heads: { 7: HEAD },
        cis: { 7: "finished" },
        readTakesMs: 1_000,
      });

      await sync();

      expect([
        ci.finishedHead("run-1", SYNCED_AT.getTime()),
        ci.finishedHead("run-1", SYNCED_AT.getTime() + 1),
      ]).toEqual([HEAD, undefined]);
    });

    // 控える間は記録を捨てないので、その間に修正が終わっても、修正の開始より前に読んだ記録と分かる。
    test("keeps the time of the last read while it waits after the rate limit", async () => {
      const { sync, ci, setNow } = setUp({
        states: { 7: "open" },
        heads: { 7: HEAD },
        cis: { 7: "finished" },
        rateLimited: { "acme/web": 1 },
      });
      await sync();
      const fixStartedAt = SYNCED_AT.getTime() + 60_000;

      setNow(new Date(SYNCED_AT.getTime() + RATE_LIMIT_BACKOFF_MS - 1));
      await sync();

      expect([
        ci.finishedHead("run-1"),
        ci.finishedHead("run-1", fixStartedAt),
      ]).toEqual([HEAD, undefined]);
    });

    test("forgets the CI of an item whose pull request ended", async () => {
      const { sync, ci } = setUp({ states: { 7: "merged" } });
      ci.set("run-1", HEAD, "finished");

      await sync();

      expect(ci.finishedHead("run-1")).toBeUndefined();
    });
  });

  describe("the conflict mark of an item in review", () => {
    test("marks an item whose open pull request conflicts", async () => {
      const { sync, conflicts } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "conflicting" },
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test("unmarks an item whose open pull request is mergeable again", async () => {
      const { sync, conflicts } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "mergeable" },
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("keeps the mark of an item while GitHub has not computed the conflict", async () => {
      const { sync, conflicts } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "unknown" },
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test("does not mark an item while GitHub has not computed the conflict", async () => {
      const { sync, conflicts } = setUp({
        states: { 7: "open" },
        mergeables: { 7: "unknown" },
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("keeps the mark of an item whose pull request cannot be read", async () => {
      const { sync, conflicts } = setUp({ states: {}, marked: ["run-1"] });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test("does not mark an item whose pull request cannot be read", async () => {
      const { sync, conflicts } = setUp({ states: {} });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test.each(["merged", "closed"] satisfies PullRequestState[])(
      "drops the mark of an item whose pull request is %s",
      async (state) => {
        const { sync, conflicts } = setUp({
          states: { 7: state },
          marked: ["run-1"],
        });

        await sync();

        expect(conflicts.has("run-1")).toBe(false);
      },
    );

    test("drops the mark of an item that has left review", async () => {
      const { sync, conflicts } = setUp({
        states: { 7: "open" },
        marked: ["run-9"],
      });

      await sync();

      expect(conflicts.has("run-9")).toBe(false);
    });

    test("drops the mark of an item whose run has no pull request", async () => {
      const { sync, conflicts } = setUp({
        runs: [run("run-1", "item-1", null)],
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("marks an item by its latest run only", async () => {
      const { sync, conflicts } = setUp({
        runs: [run("run-3", "item-1", 9), run("run-1", "item-1", 7)],
        states: { 7: "open", 9: "open" },
        mergeables: { 7: "conflicting", 9: "mergeable" },
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("drops the mark of the pull request that was closed and made again", async () => {
      const { sync, conflicts } = setUp({
        runs: [run("run-3", "item-1", 9)],
        states: { 9: "open" },
        mergeables: { 9: "mergeable" },
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("does not carry the mark of the closed pull request over to the new one", async () => {
      const { sync, conflicts } = setUp({
        runs: [run("run-3", "item-1", 9)],
        states: { 9: "open" },
        mergeables: { 9: "unknown" },
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-3")).toBe(false);
    });

    test("marks each item on its own", async () => {
      const { sync, conflicts } = setUp({
        runs: [run("run-2", "item-2", 8), run("run-1", "item-1", 7)],
        states: { 7: "open", 8: "open" },
        mergeables: { 8: "conflicting" },
      });

      await sync();

      expect([conflicts.has("run-1"), conflicts.has("run-2")]).toEqual([
        false,
        true,
      ]);
    });
  });

  describe("a pull request that a continuation run made", () => {
    // 入力待ちから続けた実行が作った PR。作業のフォルダは、連なりの最初の実行 run-0 のものである。
    const ORIGIN: InReviewRun = {
      ...run("run-1", "item-1", 7),
      continuesRunId: "run-0",
    };
    const ROOT = "acme/web /data/runs/run-0/worktree feature/afk-run-1";

    test.each(["merged", "closed"] satisfies PullRequestState[])(
      "removes the worktree of the run at the root when the pull request is %s",
      async (state) => {
        const { sync, removed } = setUp({
          runs: [ORIGIN],
          states: { 7: state },
        });

        await sync();

        expect(removed).toEqual([ROOT]);
      },
    );

    test("schedules the cleanup by the run at the root when it cannot remove the worktree", async () => {
      const { sync, scheduled } = setUp({
        runs: [ORIGIN],
        states: { 7: "merged" },
        removeWorktree: () => Promise.reject(new Error("worktree is locked")),
      });

      await sync();

      expect(scheduled.map((cleanup) => cleanup.runId)).toEqual(["run-0"]);
    });

    describe("while a revision run of it goes on", () => {
      const RUNNING = revision("run-2", ORIGIN);

      function revising(options: Options = {}): ReturnType<typeof setUp> {
        return setUp({
          runs: [],
          revising: [RUNNING],
          byId: { "run-1": ORIGIN, "run-2": RUNNING },
          ...options,
        });
      }

      test("removes the worktree of the run at the root when the pull request ends", async () => {
        const { sync, removed } = revising({ states: { 7: "closed" } });

        await sync();

        expect(removed).toEqual([ROOT]);
      });

      test("schedules the cleanup by the run at the root while the stopped flow is still running", async () => {
        const { sync, scheduled } = revising({
          states: { 7: "closed" },
          active: true,
        });

        await sync();

        expect(scheduled.map((cleanup) => cleanup.runId)).toEqual(["run-0"]);
      });
    });
  });

  describe("a revision run that is running or paused", () => {
    const ORIGIN = run("run-1", "item-1", 7);
    const RUNNING = revision("run-2", ORIGIN);
    const PAUSED = revision("run-2", ORIGIN, "paused");

    // タスクが確認待ちにない。修正の実行だけが、タスクの PR を指す。
    function revising(
      current: RevisingRun,
      options: Options = {},
    ): ReturnType<typeof setUp> {
      return setUp({
        runs: [],
        revising: [current],
        byId: { "run-1": ORIGIN, "run-2": current },
        ...options,
      });
    }

    const CANCELED_REVISION: RunChanges = {
      result: "canceled",
      finishedAt: SYNCED_AT,
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
    };

    test("finishes a running item in one change when the pull request is merged", async () => {
      const { sync, statuses } = revising(RUNNING, { states: { 7: "merged" } });

      await sync();

      expect(statuses).toEqual([
        [
          "item-1",
          "running",
          "done",
          {
            at: SYNCED_AT,
            actor: "factory",
            reason: "pr_merged",
            runId: "run-1",
            run: { humanCommitCount: 0 },
            otherRun: { id: "run-2", changes: CANCELED_REVISION },
            withdrawRequests: true,
          },
        ],
      ]);
    });

    test.each([
      ["running", RUNNING],
      ["paused", PAUSED],
    ] as const)(
      "moves a %s item to the wait for the CI in one change when the pull request is merged with a merge commit",
      async (status, current) => {
        const { sync, statuses } = revising(current, {
          states: { 7: "merged" },
          mergeCommits: { 7: "e".repeat(40) },
          byId: { "run-1": ORIGIN, "run-2": current },
        });

        await sync();

        expect(statuses[0]?.slice(0, 3)).toEqual([
          "item-1",
          status,
          "merge_checking",
        ]);
      },
    );

    test("cancels a paused item in one change when the pull request is closed", async () => {
      const { sync, statuses } = revising(PAUSED, {
        states: { 7: "closed" },
        byId: { "run-1": ORIGIN, "run-2": PAUSED },
      });

      await sync();

      expect(statuses).toEqual([
        [
          "item-1",
          "paused",
          "canceled",
          {
            at: SYNCED_AT,
            actor: "factory",
            reason: "pr_closed",
            runId: "run-1",
            otherRun: { id: "run-2", changes: CANCELED_REVISION },
            withdrawRequests: true,
          },
        ],
      ]);
    });

    test("counts the human commits from the start commit of the run that made the pull request", async () => {
      const { sync, calls } = revising(RUNNING, { states: { 7: "merged" } });

      await sync();

      expect(calls[1]).toBe(`commits acme/web #7 ${"a".repeat(40)}`);
    });

    test("stops the flow of the revision run after writing, then removes the worktree of the run that made the pull request", async () => {
      const { sync, calls, stopped, removed } = revising(RUNNING, {
        states: { 7: "closed" },
      });

      await sync();

      expect({ calls, stopped, removed }).toEqual({
        calls: ["finish", "stop", "remove"],
        stopped: ["run-2"],
        removed: ["acme/web /data/runs/run-1/worktree feature/afk-run-1"],
      });
    });

    test("leaves the worktree to the cleanup while the stopped flow is still running", async () => {
      const { sync, removed, scheduled } = revising(RUNNING, {
        states: { 7: "closed" },
        active: true,
      });

      await sync();

      expect({ removed, scheduled }).toEqual({
        removed: [],
        scheduled: [
          {
            runId: "run-1",
            repository: "acme/web",
            branch: "feature/afk-run-1",
            removeRunFolder: false,
            dueAtMs: SYNCED_AT.getTime(),
          },
        ],
      });
    });

    test.each([
      ["merged", { 7: "merged" }],
      ["closed", { 7: "closed" }],
    ] satisfies [string, Record<number, PullRequestState>][])(
      "leaves a revision run in the critical section alone when the pull request is %s",
      async (_case, states) => {
        const { sync, statuses, stopped, removed } = revising(RUNNING, {
          states,
          critical: true,
        });

        await sync();

        expect({ statuses, stopped, removed }).toEqual({
          statuses: [],
          stopped: [],
          removed: [],
        });
      },
    );

    test("leaves the run alone when it enters the critical section while the commits are counted", async () => {
      const { sync, statuses, stopped } = revising(RUNNING, {
        states: { 7: "merged" },
        critical: "after_turn",
      });

      await sync();

      expect({ statuses, stopped }).toEqual({ statuses: [], stopped: [] });
    });

    test.each([
      [
        "has finished",
        { "run-1": ORIGIN, "run-2": { ...RUNNING, result: "succeeded" } },
      ],
      ["is gone", { "run-1": ORIGIN }],
    ] satisfies [string, Record<string, Run>][])(
      "leaves the item for the next round when the revision run %s while the commits are counted",
      async (_case, byId) => {
        const { sync, statuses, stopped } = revising(RUNNING, {
          states: { 7: "merged" },
          byId,
        });

        await sync();

        expect({ statuses, stopped }).toEqual({ statuses: [], stopped: [] });
      },
    );

    test("does not remove the worktree when the item had already moved", async () => {
      const { sync, removed } = revising(RUNNING, {
        states: { 7: "closed" },
        finished: false,
      });

      await sync();

      expect(removed).toEqual([]);
    });

    test("does not schedule a cleanup when the item had already moved", async () => {
      const { sync, scheduled } = revising(RUNNING, {
        states: { 7: "closed" },
        finished: false,
        active: true,
      });

      await sync();

      expect(scheduled).toEqual([]);
    });

    test("does not stop the flow when the item had already moved", async () => {
      const { sync, stopped } = revising(RUNNING, {
        states: { 7: "closed" },
        finished: false,
      });

      await sync();

      expect(stopped).toEqual([]);
    });

    test("leaves the item while the pull request is open", async () => {
      const { sync, statuses } = revising(RUNNING, { states: { 7: "open" } });

      await sync();

      expect(statuses).toEqual([]);
    });

    test("skips a revision run whose run that made the pull request is gone", async () => {
      const { sync, read } = revising(RUNNING, {
        states: { 7: "closed" },
        byId: { "run-2": RUNNING },
      });

      await sync();

      expect(read).toEqual([]);
    });

    test("reads the pull request of an item only once", async () => {
      const { sync, read } = setUp({
        states: { 7: "open" },
        revising: [RUNNING],
        byId: { "run-1": ORIGIN, "run-2": RUNNING },
      });

      await sync();

      expect(read).toEqual([7]);
    });

    test("does not ask for the automatic resolution of an item that is only revising", async () => {
      const { sync, autoResolutions } = revising(RUNNING, {
        states: { 7: "open" },
        mergeables: { 7: "conflicting" },
        marked: ["run-1"],
      });

      await sync();

      expect(autoResolutions).toEqual([]);
    });

    test("does not mark an item that is only revising", async () => {
      const { sync, conflicts } = revising(RUNNING, {
        states: { 7: "open" },
        mergeables: { 7: "conflicting" },
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("keeps the mark of an item that is only revising", async () => {
      const { sync, conflicts } = revising(RUNNING, {
        states: { 7: "open" },
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test("does not unmark an item that is only revising", async () => {
      const { sync, conflicts } = revising(RUNNING, {
        states: { 7: "open" },
        mergeables: { 7: "mergeable" },
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test("keeps the mark of an item that is only revising while its pull request cannot be read", async () => {
      const { sync, conflicts } = revising(RUNNING, {
        states: {},
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test.each(["merged", "closed"] satisfies PullRequestState[])(
      "drops the mark of an item that is only revising when its pull request is %s",
      async (state) => {
        const { sync, conflicts } = revising(RUNNING, {
          states: { 7: state },
          marked: ["run-1"],
        });

        await sync();

        expect(conflicts.has("run-1")).toBe(false);
      },
    );

    test("drops the mark of an item that is only revising when its pull request cannot be finished yet", async () => {
      const { sync, conflicts } = revising(RUNNING, {
        states: { 7: "merged" },
        critical: true,
        marked: ["run-1"],
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(false);
    });

    test("keeps the mark of an item that is revised and back in review while GitHub has not computed the conflict", async () => {
      const options: Options = {
        runs: [],
        revising: [RUNNING],
        byId: { "run-1": ORIGIN, "run-2": RUNNING },
        states: { 7: "open" },
        marked: ["run-1"],
      };
      const { sync, conflicts } = setUp(options);
      await sync();
      options.runs = [ORIGIN];
      options.revising = [];
      options.mergeables = { 7: "unknown" };

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });
  });
});

// 別のリポジトリの、確認待ちの実行。
function runIn(
  repository: string,
  id: string,
  workItemId: string,
  prNumber: number,
): InReviewRun {
  return { ...run(id, workItemId, prNumber), repository };
}

describe("the read of the states of the pull requests", () => {
  const TWO_REPOSITORIES = [
    run("run-1", "item-1", 7),
    run("run-2", "item-2", 8),
    runIn("acme/api", "run-3", "item-3", 7),
  ];

  test("asks once for each repository with waiting pull requests", async () => {
    const { sync, queries } = setUp({ runs: TWO_REPOSITORIES });

    await sync();

    expect(queries).toEqual([
      ["acme/web", [7, 8]],
      ["acme/api", [7]],
    ]);
  });

  test("takes in the items of a repository before it reads the next repository", async () => {
    const { sync, finishedBeforeQuery } = setUp({
      runs: TWO_REPOSITORIES,
      states: { 7: "closed" },
    });

    await sync();

    expect(finishedBeforeQuery).toEqual([0, 1]);
  });

  test("includes the pull request of a revising item in the query of its repository", async () => {
    const origin = run("run-1", "item-1", 7);
    const { sync, queries } = setUp({
      runs: [run("run-2", "item-2", 8)],
      revising: [revision("run-3", origin)],
      byId: { "run-1": origin },
    });

    await sync();

    expect(queries).toEqual([["acme/web", [8, 7]]]);
  });

  test("does not ask when no pull request waits", async () => {
    const { sync, queries } = setUp({ runs: [] });

    await sync();

    expect(queries).toEqual([]);
  });

  test("leaves an item alone when its pull request could not be read", async () => {
    const { sync, statuses } = setUp({
      runs: TWO_REPOSITORIES,
      states: { 8: "closed" },
    });

    await sync();

    expect(statuses.map(([id]) => id)).toEqual(["item-2"]);
  });

  describe("when GitHub limits the rate", () => {
    test("asks no more repository after the one that hit the limit", async () => {
      const { sync, queries } = setUp({
        runs: TWO_REPOSITORIES,
        rateLimited: { "acme/web": 0 },
      });

      await sync();

      expect(queries.map(([repository]) => repository)).toEqual(["acme/web"]);
    });

    test("does not close an item whose pull request it could not read", async () => {
      const { sync, statuses } = setUp({
        runs: TWO_REPOSITORIES,
        states: { 7: "closed", 8: "closed" },
        rateLimited: { "acme/web": 0 },
      });

      await sync();

      expect(statuses).toEqual([]);
    });

    test("still takes in the repositories read before the limit", async () => {
      const { sync, statuses } = setUp({
        runs: TWO_REPOSITORIES,
        states: { 7: "closed" },
        rateLimited: { "acme/api": 0 },
      });

      await sync();

      expect(statuses.map(([id]) => id)).toEqual(["item-1"]);
    });

    test("takes in the items it read before the limit and leaves the rest unknown", async () => {
      const { sync, statuses } = setUp({
        runs: [
          run("run-1", "item-1", 7),
          run("run-2", "item-2", 8),
          runIn("acme/api", "run-3", "item-3", 9),
        ],
        states: { 7: "closed", 8: "closed", 9: "closed" },
        rateLimited: { "acme/web": 1 },
      });

      await sync();

      expect(statuses.map(([id]) => id)).toEqual(["item-1"]);
    });

    test("keeps the conflict mark of an item it could not read", async () => {
      const { sync, conflicts } = setUp({
        marked: ["run-1"],
        rateLimited: { "acme/web": 0 },
      });

      await sync();

      expect(conflicts.has("run-1")).toBe(true);
    });

    test("skips the rounds until the wait is over", async () => {
      const { sync, queries, setNow } = setUp({
        rateLimited: { "acme/web": 0 },
      });
      await sync();

      setNow(new Date(SYNCED_AT.getTime() + RATE_LIMIT_BACKOFF_MS - 1));
      await sync();

      expect(queries).toHaveLength(1);
    });

    test("asks again when the wait is over", async () => {
      const { sync, queries, setNow } = setUp({
        rateLimited: { "acme/web": 0 },
      });
      await sync();

      setNow(new Date(SYNCED_AT.getTime() + RATE_LIMIT_BACKOFF_MS));
      await sync();

      expect(queries).toHaveLength(2);
    });

    test("asks in every round while the rate is not limited", async () => {
      const { sync, queries } = setUp({});

      await sync();
      await sync();

      expect(queries).toHaveLength(2);
    });

    test("logs the wait once in English", async () => {
      const { sync, logs, setNow } = setUp({ rateLimited: { "acme/web": 0 } });
      await sync();

      setNow(new Date(SYNCED_AT.getTime() + 60_000));
      await sync();

      expect(logs).toEqual([
        "GitHub rate limit reached while reading pull requests of acme/web; skip the sync of pull requests for 10 minutes",
      ]);
    });
  });
});
