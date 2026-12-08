import { describe, expect, test } from "bun:test";

import type {
  BranchCommit,
  PullRequestCommits,
} from "@/server/application/ports/git-workspace";
import type { PullRequestState } from "@/server/application/ports/pull-request-host";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { COMMIT_TRAILER } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const SYNCED_AT = new Date("2026-12-04T09:00:00.000Z");

function run(id: string, workItemId: string, prNumber: number | null): Run {
  return {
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
    closeReason: null,
    humanCommitCount: null,
    setupDraft: null,
    setupVersion: 0,
    setupApproval: null,
    setupNotice: null,
    setupVerification: null,
  };
}

// 初期設定の実行。案作りを終えているので、案を持つ。
function setupRun(id: string, workItemId: string, prNumber: number): Run {
  return {
    ...run(id, workItemId, prNumber),
    setupDraft: {
      setup: [],
      checks: [],
      prTemplate: null,
      protectedPaths: [],
      excluded: [],
      removedChecks: [],
      reviewPoints: [],
      claudeMd: null,
    },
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
  runs?: readonly Run[];
  /** PR の番号ごとの状態。ない番号は読めない。 */
  states?: Readonly<Record<number, PullRequestState>>;
  removeWorktree?: () => Promise<void>;
  /** 作業項目を完了にできたか。省くとできる。 */
  finished?: boolean;
  /** PR の参照を読んだ結果。`throw` なら例外を投げる。省くとエージェントのコミットだけ。 */
  read?: PullRequestCommits | "throw";
};

// 偽の ports で取り込みを組み立て、呼び出しと書き込みを記録する。
// `calls` には、git の順番待ち、PR の参照の読み出し、状態の移し、worktree の片付けを、起きた順に残す。
function setUp(options: Options = {}) {
  const statuses: [string, WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const removed: string[] = [];
  const read: number[] = [];
  const errors: unknown[] = [];
  const scheduled: RunCleanup[] = [];
  const calls: string[] = [];
  const config: string[] = [];
  const sync = createSyncPullRequests({
    runs: { listInReview: () => options.runs ?? [run("run-1", "item-1", 7)] },
    workItems: {
      finish: (id, from, to, change) => {
        calls.push("finish");
        statuses.push([id, from, to, change]);
        return options.finished ?? true;
      },
    },
    clock: { now: () => SYNCED_AT },
    pullRequests: {
      state: async (_fullName, number) => {
        read.push(number);
        return options.states?.[number];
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
  return { sync, statuses, removed, read, errors, scheduled, calls, config };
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
            ...counted,
          },
        ],
      ]);
    },
  );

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

  test("forgets the config of the repository and asks to start when a setup pull request is merged", async () => {
    const { sync, config } = setUp({
      runs: [setupRun("run-1", "item-1", 7)],
      states: { 7: "merged" },
    });

    await sync();

    expect(config).toEqual(["clear acme/web", "forget acme/web", "may start"]);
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
});
