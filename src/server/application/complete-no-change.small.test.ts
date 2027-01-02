import { describe, expect, test } from "bun:test";

import { createCompleteNoChange } from "@/server/application/complete-no-change";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { InputRequest } from "@/server/domain/input-request";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-10T09:00:00.000Z");
const NOW = new Date("2026-12-10T09:10:00.000Z");
const START = "a".repeat(40);

const STOPPED: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: START,
  phase: "verifying",
  fixCount: 0,
  result: "failed",
  failureKind: "no_commits",
  failureDetail: "the agent made no commits",
  failedCheck: null,
  finishedAt: AT,
  activeMs: 1000,
  costUsd: 0.5,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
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
};

const OPEN: InputRequest = {
  id: "request-1",
  workItemId: "item-1",
  runId: "run-1",
  failureKind: "no_commits",
  facts: null,
  factsUnreadable: false,
  brief: null,
  agentMessage: null,
  agentMessageTruncated: false,
  askedAt: AT,
  note: null,
  answeredAt: null,
  answeredEntry: null,
  continuationRunId: null,
  closedAt: null,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: "acme/web",
  status: "awaiting_input",
  createdAt: AT,
  updatedAt: AT,
  position: 0,
  effectiveProductId: null,
};

type Options = {
  readonly status?: WorkItemStatus | null;
  readonly open?: InputRequest | null;
  readonly run?: Run | null;
  readonly worktree?: boolean;
  readonly head?: string | undefined;
  readonly clean?: boolean;
  // 作業のフォルダの HEAD が指すブランチ。省くと、止まった実行のブランチ。null は、ブランチを離れた状態(detached HEAD)。
  readonly currentBranch?: string | null;
  readonly gitFails?: boolean;
  readonly finished?: boolean;
  // 作業のフォルダを読んで待つ間に、ほかの要求が書き換えた後の値。
  readonly statusAfterRead?: WorkItemStatus;
  readonly openAfterRead?: InputRequest | null;
};

function setUp(options: Options = {}) {
  const finishes: [string, string, string, StatusChange][] = [];
  const reads: string[] = [];
  const closeRequests = { count: 0 };
  const state = {
    status: options.status === undefined ? "awaiting_input" : options.status,
    open: options.open === undefined ? OPEN : options.open,
  };
  const complete = createCompleteNoChange({
    workItems: {
      findById: () =>
        state.status === null ? undefined : { ...ITEM, status: state.status },
      finish: (id, from, to, change) => {
        finishes.push([id, from, to, change]);
        return options.finished ?? true;
      },
    },
    runs: {
      findById: () =>
        options.run === null ? undefined : (options.run ?? STOPPED),
    },
    inputRequests: { findOpen: () => state.open ?? undefined },
    git: {
      hasWorktree: async (path) => {
        reads.push(path);
        return options.worktree ?? true;
      },
      branchHead: async (fullName, path, branch) => {
        reads.push(`${fullName} ${path}#${branch}`);
        if (options.gitFails === true) throw new Error("git failed");
        state.status = options.statusAfterRead ?? state.status;
        state.open =
          options.openAfterRead === undefined
            ? state.open
            : options.openAfterRead;
        return "head" in options ? options.head : START;
      },
      isClean: async () => options.clean ?? true,
      currentBranch: async () =>
        "currentBranch" in options ? options.currentBranch : "feature/afk-1",
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onMayClose: () => {
      closeRequests.count += 1;
    },
  });
  return { complete, finishes, reads, closeRequests };
}

const INPUT = {
  inputRequestId: "request-1",
  closeIssue: false,
  entry: "screen",
} as const;

describe("createCompleteNoChange", () => {
  test("returns success for a stop that left the work untouched", async () => {
    const { complete } = setUp();

    expect(await complete("item-1", INPUT)).toEqual({ ok: true });
  });

  test("moves the item from awaiting input to done as a person", async () => {
    const { complete, finishes } = setUp();

    await complete("item-1", INPUT);

    expect(finishes).toEqual([
      [
        "item-1",
        "awaiting_input",
        "done",
        {
          at: NOW,
          actor: "human",
          reason: "no_change_needed",
          entry: "screen",
          runId: "run-1",
          inputRequests: "close",
          withdrawRequests: true,
          closeIssue: false,
          cleanup: {
            kind: "schedule",
            cleanup: {
              runId: "run-1",
              repository: "acme/web",
              branch: "feature/afk-1",
              removeRunFolder: false,
              dueAtMs: NOW.getTime(),
            },
          },
        },
      ],
    ]);
  });

  describe("closing the Issue", () => {
    const CLOSING = {
      inputRequestId: "request-1",
      closeIssue: true,
      entry: "screen",
    } as const;

    test("asks for the plan to close the Issue in the same write as the completion", async () => {
      const { complete, finishes } = setUp();

      await complete("item-1", CLOSING);

      expect(finishes[0]?.[3].closeIssue).toBe(true);
    });

    test("does not ask for the plan when the person chose to keep the Issue open", async () => {
      const { complete, finishes } = setUp();

      await complete("item-1", INPUT);

      expect(finishes[0]?.[3].closeIssue).toBe(false);
    });

    test("asks the round that closes Issues to run when the plan was asked for", async () => {
      const { complete, closeRequests } = setUp();

      await complete("item-1", CLOSING);

      expect(closeRequests.count).toBe(1);
    });

    test.each([
      ["the person chose to keep the Issue open", INPUT, {}],
      ["the write was refused", CLOSING, { finished: false }],
      ["the work changed", CLOSING, { clean: false }],
    ] as const)(
      "does not ask the round to run when %s",
      async (_case, input, options) => {
        const { complete, closeRequests } = setUp(options);

        await complete("item-1", input);

        expect(closeRequests.count).toBe(0);
      },
    );
  });

  test("reads the worktree and the branch of the run that stopped", async () => {
    const { complete, reads } = setUp();

    await complete("item-1", INPUT);

    expect(reads).toEqual([
      "/data/runs/run-1/worktree",
      "acme/web /data/runs/run-1/worktree#feature/afk-1",
    ]);
  });

  test("cleans up the worktree that the chain of continuations owns", async () => {
    const { complete, finishes } = setUp({
      run: { ...STOPPED, id: "run-2", continuesRunId: "run-1" },
      open: { ...OPEN, runId: "run-2" },
    });

    await complete("item-1", INPUT);

    expect(finishes[0]?.[3].cleanup).toMatchObject({
      cleanup: { runId: "run-1" },
    });
  });

  test("records the run that stopped in the history", async () => {
    const { complete, finishes } = setUp({
      run: { ...STOPPED, id: "run-2", continuesRunId: "run-1" },
      open: { ...OPEN, runId: "run-2" },
    });

    await complete("item-1", INPUT);

    expect(finishes[0]?.[3].runId).toBe("run-2");
  });

  test("tells that the item is gone", async () => {
    const { complete } = setUp({ status: null });

    expect(await complete("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Options]>([
    ["the item does not wait for input", { status: "running" }],
    ["there is no open stop", { open: null }],
    ["the person has answered already", { open: { ...OPEN, answeredAt: AT } }],
    ["the run that stopped is gone", { run: null }],
    ["the run has no start commit", { run: { ...STOPPED, startSha: null } }],
    ["the worktree is gone", { worktree: false }],
    ["git could not be read", { gitFails: true }],
    [
      "the item changed while it read the worktree",
      { statusAfterRead: "canceled" },
    ],
    ["the write was refused", { finished: false }],
  ])("refuses with not_completable when %s", async (_case, options) => {
    const { complete } = setUp(options);

    expect(await complete("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_completable",
    });
  });

  test.each<[string, Options]>([
    ["the branch moved from the start commit", { head: "b".repeat(40) }],
    ["the branch is gone", { head: undefined }],
    ["a change is not committed", { clean: false }],
    // ブランチの先頭と作業ツリーが手つかずでも、HEAD が別の所にあれば、そこのコミットは片付けで失われる。
    ["HEAD left the branch (detached)", { currentBranch: null }],
    ["HEAD is on another branch", { currentBranch: "scratch" }],
  ])("refuses with work_changed when %s", async (_case, options) => {
    const { complete } = setUp(options);

    expect(await complete("item-1", INPUT)).toEqual({
      ok: false,
      reason: "work_changed",
    });
  });

  test("refuses with input_request_changed when the screen showed another stop", async () => {
    const { complete } = setUp();

    expect(
      await complete("item-1", {
        inputRequestId: "request-0",
        closeIssue: false,
        entry: "screen",
      }),
    ).toEqual({
      ok: false,
      reason: "input_request_changed",
    });
  });

  test("refuses with input_request_changed when the stop changed while it read the worktree", async () => {
    const { complete } = setUp({ openAfterRead: { ...OPEN, id: "request-2" } });

    expect(await complete("item-1", INPUT)).toEqual({
      ok: false,
      reason: "input_request_changed",
    });
  });

  test.each<[string, Options]>([
    ["the stop was refused", { open: null }],
    ["the work changed", { clean: false }],
  ])("writes nothing when %s", async (_case, options) => {
    const { complete, finishes } = setUp(options);

    await complete("item-1", INPUT);

    expect(finishes).toEqual([]);
  });
});
