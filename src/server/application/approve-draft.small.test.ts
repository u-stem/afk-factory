import { describe, expect, test } from "bun:test";

import {
  createApproveDraft,
  type DraftApprovalInput,
} from "@/server/application/approve-draft";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { ConfigDraft } from "@/server/domain/config-draft";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-08T09:00:00.000Z");
const PRESSED_AT = new Date("2026-12-08T08:00:00.000Z");

const DRAFT: ConfigDraft = {
  setup: [{ run: "bun install", source: null, reason: "lockfile" }],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: ["db/**"],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: "# web\n",
};

const RUN: Run = {
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "chore/afk-1",
  startedAt: NOW,
  startSha: "a".repeat(40),
  phase: "drafting",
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
  pauseReason: "draft_approval",
  pausedAt: NOW,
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
  setupDraft: DRAFT,
  setupVersion: 3,
  setupApproval: null,
  setupNotice: null,
  setupVerification: null,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "cli",
  number: 1,
  title: "acme/web の初期設定",
  kind: "setup",
  description: "",
  productId: null,
  repository: "acme/web",
  status: "paused",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

const INPUT: DraftApprovalInput = {
  version: 3,
  setup: ["bun install --frozen-lockfile"],
  checks: [{ name: "test", run: "bun test" }],
  claudeMd: true,
};

type Options = {
  run?: Run | undefined;
  item?: WorkItem | undefined;
  /** 書き込みが、状態が変わっていて負けたことにする。 */
  lost?: boolean;
};

function setUp(options: Options = {}) {
  const writes: {
    from: WorkItemStatus;
    to: WorkItemStatus;
    change: StatusChange;
  }[] = [];
  const started: string[] = [];
  const run = "run" in options ? options.run : RUN;
  const item = "item" in options ? options.item : ITEM;
  const approve = createApproveDraft({
    workItems: {
      findById: (id) => (id === "item-1" ? item : undefined),
      setStatus: (_id, from, to, change) => {
        writes.push({ from, to, change });
        return options.lost !== true;
      },
    },
    runs: { findById: (id) => (id === "run-1" ? run : undefined) },
    clock: { now: () => NOW },
    onMayStart: () => {
      started.push("start");
    },
  });
  return { approve, writes, started };
}

function written(writes: { change: StatusChange }[]): RunChanges | undefined {
  return writes[0]?.change.run;
}

describe("createApproveDraft", () => {
  test("accepts an approval of the version that the screen showed", () => {
    const { approve } = setUp();

    expect(approve("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("stores the approval with the version, the commands and the draft's own paths", () => {
    const { approve, writes } = setUp();

    approve("item-1", "run-1", INPUT);

    expect(written(writes)?.setupApproval).toEqual({
      version: 3,
      config: {
        setup: ["bun install --frozen-lockfile"],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: ".github/pull_request_template.md",
        protectedPaths: ["db/**"],
      },
      claudeMd: true,
    });
  });

  test("keeps the status paused and records who approved in the history", () => {
    const { approve, writes } = setUp();

    approve("item-1", "run-1", INPUT);

    expect(writes).toEqual([
      {
        from: "paused",
        to: "paused",
        change: expect.objectContaining({
          at: NOW,
          actor: "human",
          reason: "draft_approved",
          runId: "run-1",
        }),
      },
    ]);
  });

  test("asks for the resume in the same write", () => {
    const { approve, writes } = setUp();

    approve("item-1", "run-1", INPUT);

    expect(written(writes)?.resumeRequestedAt).toEqual(NOW);
  });

  test("keeps the time at which the resume was asked for first", () => {
    const { approve, writes } = setUp({
      run: { ...RUN, resumeRequestedAt: PRESSED_AT },
    });

    approve("item-1", "run-1", INPUT);

    expect(written(writes)?.resumeRequestedAt).toEqual(PRESSED_AT);
  });

  test("asks the factory to look for something to start", () => {
    const { approve, started } = setUp();

    approve("item-1", "run-1", INPUT);

    expect(started).toEqual(["start"]);
  });

  test("accepts the approval again for the same version", () => {
    const { approve } = setUp({
      run: {
        ...RUN,
        setupApproval: {
          version: 3,
          config: {
            setup: [],
            checks: [{ name: "test", run: "bun test" }],
            prTemplate: null,
            protectedPaths: [],
          },
          claudeMd: false,
        },
      },
    });

    expect(approve("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("accepts an approval that leaves CLAUDE.md out", () => {
    const { approve, writes } = setUp({
      run: { ...RUN, setupDraft: { ...DRAFT, claudeMd: null } },
    });

    approve("item-1", "run-1", { ...INPUT, claudeMd: false });

    expect(written(writes)?.setupApproval?.claudeMd).toBe(false);
  });

  test.each<[string, Options]>([
    ["the work item", { item: undefined }],
    ["the run", { run: undefined }],
    ["the run of another work item", { run: { ...RUN, workItemId: "item-2" } }],
  ])("reports not found when there is no match for %s", (_case, options) => {
    const { approve } = setUp(options);

    expect(approve("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Options]>([
    [
      "a version that is not the current one",
      { run: { ...RUN, setupVersion: 4 } },
    ],
    [
      "a work item that is not paused",
      { item: { ...ITEM, status: "running" } },
    ],
    ["a run that is not paused", { run: { ...RUN, result: "running" } }],
    [
      "a pause that does not wait for an approval",
      { run: { ...RUN, pauseReason: "user" } },
    ],
    ["a run without a draft", { run: { ...RUN, setupDraft: null } }],
    ["a write that lost", { lost: true }],
  ])("is stale for %s", (_case, options) => {
    const { approve } = setUp(options);

    expect(approve("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  test("writes nothing when it is stale", () => {
    const { approve, writes } = setUp({ run: { ...RUN, setupVersion: 4 } });

    approve("item-1", "run-1", INPUT);

    expect(writes).toEqual([]);
  });

  test("does not start anything when the write lost", () => {
    const { approve, started } = setUp({ lost: true });

    approve("item-1", "run-1", INPUT);

    expect(started).toEqual([]);
  });

  test("refuses a CLAUDE.md that the draft does not have", () => {
    const { approve } = setUp({
      run: { ...RUN, setupDraft: { ...DRAFT, claudeMd: null } },
    });

    expect(approve("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "no_claude_md",
    });
  });
});
