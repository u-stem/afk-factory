import { describe, expect, test } from "bun:test";

import { createApproveDesign } from "@/server/application/approve-design";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RunDesign } from "@/server/domain/design";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const DIGEST = "d".repeat(64);

const WAITING: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: "a".repeat(40),
  phase: "designing",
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
  pauseReason: "design_review",
  pausedAt: AT,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  closeReason: null,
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
  risk: null,
  targetSha: null,
  conflictHeadSha: null,
};

const DESIGN: RunDesign = {
  runId: "run-1",
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: [],
  digest: DIGEST,
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: AT,
  approvedAt: null,
  approvedDigest: null,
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
  pattern: "design_first",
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
    readonly design?: RunDesign | null;
    readonly worktree?: boolean;
    readonly written?: boolean;
    // 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の値。
    readonly runAfterCheck?: Run;
    readonly statusAfterCheck?: WorkItemStatus;
    readonly designAfterCheck?: RunDesign | null;
  } = {},
) {
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const worktrees: string[] = [];
  const started = { count: 0 };
  const state = {
    status: options.status === undefined ? "paused" : options.status,
    run: options.run ?? WAITING,
    design: options.design === undefined ? DESIGN : options.design,
  };
  const approve = createApproveDesign({
    workItems: {
      findById: () =>
        state.status === null ? undefined : { ...ITEM, status: state.status },
      setStatus: (_id, from, to, change) => {
        changes.push([from, to, change]);
        return options.written ?? true;
      },
    },
    runs: { findById: () => state.run },
    runDesigns: {
      findByRun: () => state.design ?? undefined,
    },
    git: {
      hasWorktree: async (path) => {
        worktrees.push(path);
        state.run = options.runAfterCheck ?? state.run;
        state.status = options.statusAfterCheck ?? state.status;
        state.design =
          options.designAfterCheck === undefined
            ? state.design
            : options.designAfterCheck;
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

describe("createApproveDesign", () => {
  test("writes the approval of the digest that the person saw", async () => {
    const { approve, changes } = setUp();

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(changes[0]?.[2].designApproval).toEqual({ digest: DIGEST });
  });

  test("writes the approval, the history and the resume request in one change of the status", async () => {
    const { approve, changes } = setUp();

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(changes).toEqual([
      [
        "paused",
        "paused",
        {
          at: NOW,
          actor: "human",
          reason: "design_approved",
          runId: "run-1",
          run: { resumeRequestedAt: NOW } satisfies RunChanges,
          designApproval: { digest: DIGEST },
        },
      ],
    ]);
  });

  test("keeps an earlier resume request", async () => {
    const earlier = new Date("2026-12-06T09:05:00.000Z");
    const { approve, changes } = setUp({
      run: { ...WAITING, resumeRequestedAt: earlier },
    });

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(changes[0]?.[2].run?.resumeRequestedAt).toEqual(earlier);
  });

  test("asks to start after the approval", async () => {
    const { approve, started } = setUp();

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(started.count).toBe(1);
  });

  test("checks the worktree of the run", async () => {
    const { approve, worktrees } = setUp();

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("checks the worktree of the first run of the chain for a continuation run", async () => {
    const { approve, worktrees } = setUp({
      run: { ...WAITING, id: "run-2", continuesRunId: "run-1" },
    });

    await approve("item-1", "run-2", { digest: DIGEST });

    expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("does nothing again for a design already approved and resumed", async () => {
    const { approve, changes } = setUp({
      run: { ...WAITING, resumeRequestedAt: NOW },
      design: { ...DESIGN, approvedAt: NOW, approvedDigest: DIGEST },
    });

    const result = await approve("item-1", "run-1", { digest: DIGEST });

    expect({ result, changes }).toEqual({
      result: { ok: true },
      changes: [],
    });
  });

  test("does not write the approval again when the design was approved but nobody asked to resume", async () => {
    const { approve, changes } = setUp({
      design: { ...DESIGN, approvedAt: NOW, approvedDigest: DIGEST },
    });

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(changes[0]?.[2].designApproval).toBeUndefined();
  });

  test("asks to resume when the design was approved but nobody asked to resume", async () => {
    const { approve, changes } = setUp({
      design: { ...DESIGN, approvedAt: NOW, approvedDigest: DIGEST },
    });

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(changes[0]?.[2].run).toEqual({ resumeRequestedAt: NOW });
  });

  test.each<[string, Parameters<typeof setUp>[0], string]>([
    ["another digest", {}, "e".repeat(64)],
    ["the item not paused", { status: "canceled" }, DIGEST],
    ["no worktree", { worktree: false }, DIGEST],
    ["the item moved while approving", { written: false }, DIGEST],
    [
      "a pause by the user",
      { run: { ...WAITING, pauseReason: "user" } },
      DIGEST,
    ],
    [
      "a pause for the CI files",
      { run: { ...WAITING, pauseReason: "ci_files_changed" } },
      DIGEST,
    ],
    [
      "a run that is not paused",
      { run: { ...WAITING, result: "running" } },
      DIGEST,
    ],
    ["a run without a design", { design: null }, DIGEST],
  ])("refuses the approval (%s)", async (_case, options, digest) => {
    const { approve } = setUp(options);

    expect(await approve("item-1", "run-1", { digest })).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("writes nothing for an approval that it refuses", async () => {
    const { approve, changes } = setUp();

    await approve("item-1", "run-1", { digest: "e".repeat(64) });

    expect(changes).toEqual([]);
  });

  test("returns not found for an unknown item", async () => {
    const { approve } = setUp({ status: null });

    expect(await approve("item-1", "run-1", { digest: DIGEST })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("returns not found for a run of another item", async () => {
    const { approve } = setUp({ run: { ...WAITING, workItemId: "item-2" } });

    expect(await approve("item-1", "run-1", { digest: DIGEST })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    [
      "paused by the user",
      { runAfterCheck: { ...WAITING, pauseReason: "user" } },
    ],
    ["the item canceled", { statusAfterCheck: "canceled" }],
    ["the design gone", { designAfterCheck: null }],
  ])(
    "writes nothing when the run moves while checking the worktree (%s)",
    async (_case, options) => {
      const { approve, changes } = setUp(options);

      const result = await approve("item-1", "run-1", { digest: DIGEST });

      expect({ result, changes }).toEqual({
        result: { ok: false, reason: "conflict" },
        changes: [],
      });
    },
  );

  test("writes nothing again when another request approved and resumed while checking the worktree", async () => {
    const { approve, changes } = setUp({
      runAfterCheck: { ...WAITING, resumeRequestedAt: NOW },
      designAfterCheck: { ...DESIGN, approvedAt: NOW, approvedDigest: DIGEST },
    });

    const result = await approve("item-1", "run-1", { digest: DIGEST });

    expect({ result, changes }).toEqual({
      result: { ok: true },
      changes: [],
    });
  });

  test("keeps a resume request made while checking the worktree", async () => {
    const earlier = new Date("2026-12-06T09:05:00.000Z");
    const { approve, changes } = setUp({
      runAfterCheck: { ...WAITING, resumeRequestedAt: earlier },
    });

    await approve("item-1", "run-1", { digest: DIGEST });

    expect(changes[0]?.[2].run?.resumeRequestedAt).toEqual(earlier);
  });
});
