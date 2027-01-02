import { describe, expect, test } from "bun:test";

import { createPauseWorkItem } from "@/server/application/pause-work-item";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RunResult } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "running",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: "a".repeat(40),
  phase: "implementing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: "session-1",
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
};

type Options = {
  /** null なら、タスクはない。 */
  status?: WorkItemStatus | null;
  /** null なら、実行はない。 */
  runResult?: RunResult | null;
  /** 実行が、確認待ちの PR を直す修正の実行か。 */
  revision?: boolean;
  canStop?: boolean;
  /** 状態を書く前に、タスクがほかの状態へ移っていたとき。 */
  moved?: boolean;
};

// 呼び出しの順も記録する。止められるかを確かめてから、書いて、止める順を見るため。
function setUp(options: Options = {}) {
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const stopped: string[] = [];
  const calls: string[] = [];
  const pause = createPauseWorkItem({
    workItems: {
      findById: () =>
        options.status === null
          ? undefined
          : { ...ITEM, status: options.status ?? "running" },
      setStatus: (_id, from, to, change) => {
        calls.push("setStatus");
        changes.push([from, to, change]);
        return options.moved !== true;
      },
    },
    runs: {
      listByWorkItem: () =>
        options.runResult === null
          ? []
          : [
              {
                ...RUN,
                result: options.runResult ?? "running",
                originRunId: options.revision === true ? "run-0" : null,
              },
            ],
    },
    control: {
      canStop: () => {
        calls.push("canStop");
        return options.canStop ?? true;
      },
      stop: (id) => {
        calls.push("stop");
        stopped.push(id);
      },
    },
    clock: { now: () => NOW },
  });
  return { pause, changes, stopped, calls };
}

describe("createPauseWorkItem", () => {
  test("pauses a revision run like any other run", () => {
    const { pause, changes } = setUp({ revision: true });

    expect([pause("item-1"), changes.map(([from, to]) => [from, to])]).toEqual([
      { ok: true },
      [["running", "paused"]],
    ]);
  });

  test("writes the pause of a revision run as a user pause of the run", () => {
    const { pause, changes } = setUp({ revision: true });

    pause("item-1");

    expect(changes[0]?.[2].run).toEqual({
      result: "paused",
      pauseReason: "user",
      pausedAt: NOW,
      resumeAt: null,
      resumeRequestedAt: null,
    });
  });

  test("stops the flow of a revision run", () => {
    const { pause, stopped } = setUp({ revision: true });

    pause("item-1");

    expect(stopped).toEqual(["run-1"]);
  });

  test("refuses to pause a revision run in the critical section", () => {
    expect(setUp({ revision: true, canStop: false }).pause("item-1")).toEqual({
      ok: false,
      reason: "not_pausable",
    });
  });

  test("pauses the item and the run in one human change", () => {
    const { pause, changes } = setUp();

    pause("item-1");

    expect(changes).toEqual([
      [
        "running",
        "paused",
        {
          at: NOW,
          actor: "human",
          reason: "pause",
          runId: "run-1",
          run: {
            result: "paused",
            pauseReason: "user",
            pausedAt: NOW,
            resumeAt: null,
            resumeRequestedAt: null,
          },
        },
      ],
    ]);
  });

  test("stops the flow of the run", () => {
    const { pause, stopped } = setUp();

    pause("item-1");

    expect(stopped).toEqual(["run-1"]);
  });

  test("checks, writes and stops in this order", () => {
    const { pause, calls } = setUp();

    pause("item-1");

    expect(calls).toEqual(["canStop", "setStatus", "stop"]);
  });

  test("succeeds", () => {
    expect(setUp().pause("item-1")).toEqual({ ok: true });
  });

  test("answers not found for a missing item", () => {
    expect(setUp({ status: null }).pause("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Options]>([
    ["an item that is not running", { status: "paused" }],
    ["no run", { runResult: null }],
    ["a run that is not running", { runResult: "paused" }],
    ["a run inside the critical section", { canStop: false }],
    ["an item that moved meanwhile", { moved: true }],
  ])("refuses to pause (%s)", (_case, options) => {
    expect(setUp(options).pause("item-1")).toEqual({
      ok: false,
      reason: "not_pausable",
    });
  });

  test.each<[string, Options]>([
    ["a run inside the critical section", { canStop: false }],
    ["an item that moved meanwhile", { moved: true }],
  ])("stops nothing when it refuses (%s)", (_case, options) => {
    const { pause, stopped } = setUp(options);

    pause("item-1");

    expect(stopped).toEqual([]);
  });

  test("writes nothing inside the critical section", () => {
    const { pause, changes } = setUp({ canStop: false });

    pause("item-1");

    expect(changes).toEqual([]);
  });
});
