import { describe, expect, test } from "bun:test";

import { createApprovePush } from "@/server/application/approve-push";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const START = "a".repeat(40);
const HEAD = "b".repeat(40);

const HELD: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: START,
  phase: "publishing",
  fixCount: 0,
  result: "paused",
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
  pauseReason: "ci_files_changed",
  pausedAt: AT,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
  heldSha: HEAD,
  heldAt: AT,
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

const NOW = new Date("2026-12-06T09:10:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: "acme/web",
  status: "paused",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

function setUp(
  options: {
    readonly run?: Run;
    readonly status?: WorkItemStatus | null;
    readonly worktree?: boolean;
    readonly written?: boolean;
    // 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の値。
    readonly runAfterCheck?: Run;
    readonly statusAfterCheck?: WorkItemStatus;
  } = {},
) {
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const worktrees: string[] = [];
  const started = { count: 0 };
  const state = {
    status: options.status === undefined ? "paused" : options.status,
    run: options.run ?? HELD,
  };
  const approve = createApprovePush({
    workItems: {
      findById: () =>
        state.status === null ? undefined : { ...ITEM, status: state.status },
      setStatus: (_id, from, to, change) => {
        changes.push([from, to, change]);
        return options.written ?? true;
      },
    },
    runs: { findById: () => state.run },
    git: {
      hasWorktree: async (path) => {
        worktrees.push(path);
        state.run = options.runAfterCheck ?? state.run;
        state.status = options.statusAfterCheck ?? state.status;
        return options.worktree ?? true;
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onMayStart: () => {
      started.count += 1;
    },
  });
  return { approve, changes, worktrees, started };
}

describe("createApprovePush", () => {
  test("records the approval and asks to resume, keeping the item paused", async () => {
    const { approve, changes } = setUp();

    await approve("item-1", "run-1", { head: HEAD, entry: "screen" });

    expect(changes).toEqual([
      [
        "paused",
        "paused",
        {
          at: NOW,
          actor: "human",
          reason: "push_approved",
          runId: "run-1",
          run: {
            pushAllowedSha: HEAD,
            pushAllowedAt: NOW,
            pushAllowedEntry: "screen",
            resumeRequestedAt: NOW,
          } satisfies RunChanges,
        },
      ],
    ]);
  });

  test("records the entry that sent the approval", async () => {
    const { approve, changes } = setUp();

    await approve("item-1", "run-1", { head: HEAD, entry: "mcp" });

    expect(changes[0]?.[2].run?.pushAllowedEntry).toBe("mcp");
  });

  test("keeps an earlier resume request", async () => {
    const earlier = new Date("2026-12-06T09:05:00.000Z");
    const { approve, changes } = setUp({
      run: { ...HELD, resumeRequestedAt: earlier },
    });

    await approve("item-1", "run-1", { head: HEAD, entry: "screen" });

    expect(changes[0]?.[2].run?.resumeRequestedAt).toEqual(earlier);
  });

  test("asks to start after the approval", async () => {
    const { approve, started } = setUp();

    await approve("item-1", "run-1", { head: HEAD, entry: "screen" });

    expect(started.count).toBe(1);
  });

  test("checks the worktree of the run", async () => {
    const { approve, worktrees } = setUp();

    await approve("item-1", "run-1", { head: HEAD, entry: "screen" });

    expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("checks the worktree of the run that created the pull request for a revision run", async () => {
    const { approve, worktrees } = setUp({
      run: { ...HELD, id: "run-2", originRunId: "run-1" },
    });

    await approve("item-1", "run-2", { head: HEAD, entry: "screen" });

    expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("does nothing again for a commit already approved", async () => {
    const { approve, changes } = setUp({
      run: { ...HELD, pushAllowedSha: HEAD, pushAllowedAt: NOW },
    });

    const result = await approve("item-1", "run-1", {
      head: HEAD,
      entry: "screen",
    });

    expect({ result, changes }).toEqual({ result: { ok: true }, changes: [] });
  });

  test.each<[string, Parameters<typeof setUp>[0], string]>([
    ["another commit", {}, "c".repeat(40)],
    ["the item not paused", { status: "canceled" }, HEAD],
    ["no worktree", { worktree: false }, HEAD],
    ["the item moved while approving", { written: false }, HEAD],
    ["a pause by the user", { run: { ...HELD, pauseReason: "user" } }, HEAD],
  ])("refuses the approval (%s)", async (_case, options, head) => {
    const { approve } = setUp(options);

    expect(await approve("item-1", "run-1", { head, entry: "screen" })).toEqual(
      {
        ok: false,
        reason: "conflict",
      },
    );
  });

  test("returns not found for an unknown item", async () => {
    const { approve } = setUp({ status: null });

    expect(
      await approve("item-1", "run-1", { head: HEAD, entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    ["paused by the user", { runAfterCheck: { ...HELD, pauseReason: "user" } }],
    [
      "held at another commit",
      { runAfterCheck: { ...HELD, heldSha: "c".repeat(40) } },
    ],
    ["the item canceled", { statusAfterCheck: "canceled" }],
  ])(
    "writes nothing when the run moves while checking the worktree (%s)",
    async (_case, options) => {
      const { approve, changes } = setUp(options);

      const result = await approve("item-1", "run-1", {
        head: HEAD,
        entry: "screen",
      });

      expect({ result, changes }).toEqual({
        result: { ok: false, reason: "conflict" },
        changes: [],
      });
    },
  );

  test("writes nothing again when another request approved while checking the worktree", async () => {
    const { approve, changes } = setUp({
      runAfterCheck: { ...HELD, pushAllowedSha: HEAD, pushAllowedAt: NOW },
    });

    const result = await approve("item-1", "run-1", {
      head: HEAD,
      entry: "screen",
    });

    expect({ result, changes }).toEqual({ result: { ok: true }, changes: [] });
  });

  test("keeps a resume request made while checking the worktree", async () => {
    const earlier = new Date("2026-12-06T09:05:00.000Z");
    const { approve, changes } = setUp({
      runAfterCheck: { ...HELD, resumeRequestedAt: earlier },
    });

    await approve("item-1", "run-1", { head: HEAD, entry: "screen" });

    expect(changes[0]?.[2].run?.resumeRequestedAt).toEqual(earlier);
  });
});
