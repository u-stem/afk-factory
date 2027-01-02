import { describe, expect, test } from "bun:test";

import { createContinueWorkItem } from "@/server/application/continue-work-item";
import type { Run } from "@/server/application/ports/run-repository";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type {
  InputRequest,
  InputRequestFacts,
} from "@/server/domain/input-request";
import { DESCRIPTION_MAX_LENGTH } from "@/server/domain/work-item";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-10T09:00:00.000Z");
const NOW = new Date("2026-12-10T09:10:00.000Z");

const STOPPED: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: "a".repeat(40),
  phase: "verifying",
  fixCount: 2,
  result: "failed",
  failureKind: "checks_failed",
  failureDetail: "lint failed",
  failedCheck: "lint",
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

const FACTS: InputRequestFacts = {
  failedCheck: "lint",
  fixCount: 2,
  fixLimit: 2,
  activeMs: 1000,
  costUsd: 0.5,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
  headSha: null,
  changes: null,
  uncommitted: null,
  reviewFlags: null,
};

const OPEN: InputRequest = {
  id: "request-1",
  workItemId: "item-1",
  runId: "run-1",
  failureKind: "checks_failed",
  facts: FACTS,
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
  readonly written?: boolean;
  // 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の値。
  readonly statusAfterCheck?: WorkItemStatus;
  readonly openAfterCheck?: InputRequest | null;
};

function setUp(options: Options = {}) {
  const answers: [string, string | null, Date, DecisionEntry][] = [];
  const worktrees: string[] = [];
  const started = { count: 0 };
  const state = {
    status: options.status === undefined ? "awaiting_input" : options.status,
    open: options.open === undefined ? OPEN : options.open,
  };
  const continueItem = createContinueWorkItem({
    workItems: {
      findById: () =>
        state.status === null ? undefined : { ...ITEM, status: state.status },
    },
    runs: {
      findById: () =>
        options.run === null ? undefined : (options.run ?? STOPPED),
    },
    inputRequests: {
      findOpen: () => state.open ?? undefined,
      answer: (id, note, at, entry) => {
        answers.push([id, note, at, entry]);
        return options.written ?? true;
      },
    },
    git: {
      hasWorktree: async (path) => {
        worktrees.push(path);
        state.status = options.statusAfterCheck ?? state.status;
        state.open =
          options.openAfterCheck === undefined
            ? state.open
            : options.openAfterCheck;
        return options.worktree ?? true;
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onMayStart: () => {
      started.count += 1;
    },
  });
  return { continueItem, answers, worktrees, started };
}

describe("createContinueWorkItem", () => {
  test("writes the note and the time on the open stop", async () => {
    const { continueItem, answers } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "use the second option",
      entry: "screen",
    });

    expect(answers).toEqual([
      ["request-1", "use the second option", NOW, "screen"],
    ]);
  });

  test("writes the entry that answered", async () => {
    const { continueItem, answers } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "go",
      entry: "mcp",
    });

    expect(answers[0]?.[3]).toBe("mcp");
  });

  test("returns success after it writes", async () => {
    const { continueItem } = setUp();

    const result = await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "go",
      entry: "screen",
    });

    expect(result).toEqual({ ok: true });
  });

  test("writes the note without the spaces around it", async () => {
    const { continueItem, answers } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "  go on \n",
      entry: "screen",
    });

    expect(answers[0]?.[1]).toBe("go on");
  });

  test.each([
    ["an empty note", ""],
    ["a note of spaces only", " \n "],
  ])("writes null for %s", async (_case, note) => {
    const { continueItem, answers } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note,
      entry: "screen",
    });

    expect(answers[0]?.[1]).toBeNull();
  });

  test("asks to start after it writes", async () => {
    const { continueItem, started } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(started.count).toBe(1);
  });

  test("checks the worktree of the run that stopped", async () => {
    const { continueItem, worktrees } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("checks the worktree that the chain of continuations owns", async () => {
    const { continueItem, worktrees } = setUp({
      run: { ...STOPPED, id: "run-2", continuesRunId: "run-1" },
      open: { ...OPEN, runId: "run-2" },
    });

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("refuses a note over the limit and names the field", async () => {
    const { continueItem } = setUp();

    const result = await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "a".repeat(DESCRIPTION_MAX_LENGTH + 1),
      entry: "screen",
    });

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: [
        { field: "note", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    });
  });

  test("writes nothing for a note over the limit", async () => {
    const { continueItem, answers } = setUp();

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "a".repeat(DESCRIPTION_MAX_LENGTH + 1),
      entry: "screen",
    });

    expect(answers).toEqual([]);
  });

  test("tells that the item is gone", async () => {
    const { continueItem } = setUp({ status: null });

    const result = await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(result).toEqual({ ok: false, reason: "not_found" });
  });

  test.each<[string, Options]>([
    ["the item does not wait for input", { status: "running" }],
    ["there is no open stop", { open: null }],
    ["the person has answered already", { open: { ...OPEN, answeredAt: AT } }],
    ["the run that stopped is gone", { run: null }],
    [
      "the item changed while it checked the worktree",
      {
        statusAfterCheck: "canceled",
      },
    ],
    ["the write was refused", { written: false }],
  ])("refuses with not_continuable when %s", async (_case, options) => {
    const { continueItem } = setUp(options);

    const result = await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(result).toEqual({ ok: false, reason: "not_continuable" });
  });

  test("refuses with worktree_missing when the worktree is gone", async () => {
    const { continueItem } = setUp({ worktree: false });

    const result = await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(result).toEqual({ ok: false, reason: "worktree_missing" });
  });

  test("refuses with input_request_changed when the screen showed another stop", async () => {
    const { continueItem } = setUp();

    const result = await continueItem("item-1", {
      inputRequestId: "request-0",
      note: "",
      entry: "screen",
    });

    expect(result).toEqual({ ok: false, reason: "input_request_changed" });
  });

  test("refuses with input_request_changed when the stop changed while it checked the worktree", async () => {
    const { continueItem } = setUp({
      openAfterCheck: { ...OPEN, id: "request-2" },
    });

    const result = await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(result).toEqual({ ok: false, reason: "input_request_changed" });
  });

  test.each<[string, Options]>([
    ["the stop was refused", { open: null }],
    ["the worktree is gone", { worktree: false }],
    ["the write was refused", { written: false }],
  ])("does not ask to start when %s", async (_case, options) => {
    const { continueItem, started } = setUp(options);

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(started.count).toBe(0);
  });

  test("writes nothing when the worktree is gone", async () => {
    const { continueItem, answers } = setUp({ worktree: false });

    await continueItem("item-1", {
      inputRequestId: "request-1",
      note: "",
      entry: "screen",
    });

    expect(answers).toEqual([]);
  });
});
