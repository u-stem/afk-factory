import { describe, expect, test } from "bun:test";

import {
  type PausedRunFixture,
  toPausedRuns,
} from "@/server/application/paused-run.test-support";
import type { Run } from "@/server/application/ports/run-repository";
import type {
  AwakeMode,
  SleepGuard,
} from "@/server/application/ports/sleep-guard";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  createStartBlocks,
  type StartBlocks,
} from "@/server/application/start-blocks";
import type { StartIdleReason } from "@/server/application/start-state";
import { awakeMode, createKeepAwake } from "@/server/application/stay-awake";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { MAX_AUTO_RESUME_AGE_MS } from "@/server/domain/run";
import { NO_STREAKS } from "@/server/domain/scheduled-check-round";
import type { WorkItem } from "@/server/domain/work-item";

type StartCandidate = ReturnType<
  WorkItemRepository["listStartCandidates"]
>[number];

const NOW = new Date("2026-12-06T09:00:00.000Z");

const RUNNING: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: NOW,
  startSha: null,
  phase: "implementing",
  fixCount: 0,
  result: "running",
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

// 時間が経つか、人が別の場所から PR を取り込むと解ける理由。
const SELF_RESOLVING: readonly StartIdleReason[] = [
  "usage_limited",
  "usage_threshold",
  "review_backlog",
  "gh_timeout",
  "gh_network",
  "gh_rate_limited",
];

// この Mac で誰かが何かしないと解けない理由と、することがない理由。
const NEEDS_SOMEONE: readonly StartIdleReason[] = [
  "held",
  "auto_run_off",
  "busy",
  "not_logged_in",
  "login_expired",
  "codex_not_logged_in",
  "gh_not_logged_in",
  "leak_scanner_missing",
  "gh_missing",
  "gh_unexpected",
  "gh_token_rejected",
  "nothing_to_start",
];

type Input = Parameters<typeof awakeMode>[0];

const WAITING_INPUT: Input = {
  working: false,
  autoRun: true,
  keepAwake: true,
  idleReason: "usage_limited",
  startable: 1,
};

describe("awakeMode", () => {
  test.each([
    ["a run is in progress", { ...WAITING_INPUT, working: true }],
    ["auto-run is off", { ...WAITING_INPUT, working: true, autoRun: false }],
    ["nothing is waiting", { ...WAITING_INPUT, working: true, startable: 0 }],
  ])("holds the working mode (%s)", (_case, input) => {
    expect(awakeMode(input)).toBe("working");
  });

  test.each(SELF_RESOLVING)(
    "holds the waiting mode when the start is idle for a reason that resolves by itself (%s)",
    (idleReason) => {
      expect(awakeMode({ ...WAITING_INPUT, idleReason })).toBe("waiting");
    },
  );

  test.each(NEEDS_SOMEONE)(
    "holds nothing when the start is idle for a reason that needs someone at this Mac (%s)",
    (idleReason) => {
      expect(awakeMode({ ...WAITING_INPUT, idleReason })).toBeNull();
    },
  );

  test.each([
    ["a run is in progress", { ...WAITING_INPUT, working: true }],
    ["the start is waiting", WAITING_INPUT],
  ])("holds nothing when keeping awake is off (%s)", (_case, input) => {
    expect(awakeMode({ ...input, keepAwake: false })).toBeNull();
  });

  test("holds nothing before the first start check", () => {
    expect(awakeMode({ ...WAITING_INPUT, idleReason: null })).toBeNull();
  });

  test("holds nothing while waiting if auto-run is off", () => {
    expect(awakeMode({ ...WAITING_INPUT, autoRun: false })).toBeNull();
  });

  test("holds nothing while waiting if no item would proceed", () => {
    expect(awakeMode({ ...WAITING_INPUT, startable: 0 })).toBeNull();
  });
});

type Options = {
  running?: boolean;
  active?: boolean;
  autoRun?: boolean;
  keepAwake?: boolean;
  idleReason?: StartIdleReason | null;
  /** 並んでいるタスク。既定は、リポジトリが決まった着手待ちのタスク。 */
  items?: readonly Partial<StartCandidate>[];
  /** 一時停止の実行。タスクは、同じ ID の一時停止のタスクとして並ぶ。 */
  paused?: readonly (Partial<Run> & { readonly autoResumes?: number })[];
  /** 今の時刻。既定は `NOW`。 */
  now?: Date;
  /** 着手できない印のあるタスクの ID。 */
  blocked?: readonly string[];
  /** 点検の回。`running` が偽の回は、フォルダの片付けだけが残る。 */
  checks?: readonly { readonly running: boolean }[];
  /** ほかの印を付ける。`blocked` の後に呼ぶ。 */
  mark?: (blocks: StartBlocks) => void;
};

function workItemOf(id: string): WorkItem {
  return {
    id,
    source: "ui",
    number: 1,
    title: "t",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "paused",
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

function setUp(options: Options = {}) {
  const held: (AwakeMode | null)[] = [];
  const guard: Pick<SleepGuard, "hold"> = {
    hold: (mode) => {
      held.push(mode);
    },
  };
  const items = (options.items ?? []).map((item, index): StartCandidate => ({
    id: `item-${index}`,
    position: index,
    kind: "feature",
    status: "todo",
    productId: null,
    repository: "acme/web",
    awaitsPatternJudgement: false,
    startAfter: null,
    ...item,
  }));
  const paused = (options.paused ?? []).map((run, index): PausedRunFixture => ({
    ...RUNNING,
    id: `run-paused-${index}`,
    workItemId: `item-paused-${index}`,
    result: "paused",
    pauseReason: "user",
    pausedAt: NOW,
    ...run,
  }));
  const blocks = createStartBlocks();
  for (const id of options.blocked ?? []) {
    blocks.set(id, { reason: "missing_config", repository: "acme/web" });
  }
  options.mark?.(blocks);
  const keepAwake = createKeepAwake({
    guard,
    runs: {
      findRunning: () => (options.running === true ? RUNNING : undefined),
      listPaused: () => toPausedRuns(paused),
    },
    control: { hasActive: () => options.active === true },
    scheduledChecks: {
      listAttempts: () =>
        (options.checks ?? []).map(({ running }, index) => ({
          id: `attempt-${index}`,
          repository: "acme/web",
          running,
          streaks: NO_STREAKS,
        })),
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: options.autoRun ?? true,
        keepAwake: options.keepAwake ?? true,
      }),
    },
    state: { lastIdleReason: () => options.idleReason ?? null },
    workItems: {
      findById: (id) =>
        paused.some((run) => run.workItemId === id)
          ? workItemOf(id)
          : undefined,
      listStartCandidates: () => items,
    },
    blocks,
    clock: { now: () => options.now ?? NOW },
  });
  return { keepAwake, held };
}

describe("createKeepAwake", () => {
  test("holds the working mode while a run is recorded as running", () => {
    const { keepAwake, held } = setUp({ running: true });

    keepAwake();

    expect(held).toEqual(["working"]);
  });

  test("holds the working mode while a run flow is still active", () => {
    const { keepAwake, held } = setUp({ active: true });

    keepAwake();

    expect(held).toEqual(["working"]);
  });

  test.each([
    ["is running", true, "working" as const],
    ["only has its folder left to clean up", false, null],
  ])("decides the mode when a scheduled check %s", (_case, running, mode) => {
    const { keepAwake, held } = setUp({ checks: [{ running }] });

    keepAwake();

    expect(held).toEqual([mode]);
  });

  test("holds the waiting mode while a todo item waits for the usage limit to lift", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      items: [{}],
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test.each([
    ["a start time that has not come", 1, null],
    ["a start time that has come", 0, "waiting" as const],
  ])("decides the waiting mode of an item with %s", (_case, aheadMs, mode) => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      items: [{ startAfter: new Date(NOW.getTime() + aheadMs) }],
    });

    keepAwake();

    expect(held).toEqual([mode]);
  });

  test("holds the waiting mode while a run paused by the usage limit waits to resume", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ pauseReason: "usage_limit", resumeAt: NOW }],
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test("holds the waiting mode while a paused run that the user asked to resume waits", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ resumeRequestedAt: NOW }],
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test("holds the waiting mode while a run paused by a stopped factory waits to resume", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ pauseReason: "factory_stopped" }],
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test("holds nothing when the factory used up its resumes of a run that a stop paused", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ pauseReason: "factory_stopped", autoResumes: 2 }],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing when a stop paused the run longer ago than the factory resumes it", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ pauseReason: "factory_stopped" }],
      now: new Date(NOW.getTime() + MAX_AUTO_RESUME_AGE_MS + 1),
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing when the only paused run was paused by the user", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{}],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing when the only paused run waits for a CI approval", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ pauseReason: "ci_files_changed" }],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing when the only paused run that resumes by itself carries a start block", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      paused: [{ pauseReason: "usage_limit", resumeAt: NOW }],
      blocked: ["item-paused-0"],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing when review is backed up and the only todo items are blocked", () => {
    const { keepAwake, held } = setUp({
      idleReason: "review_backlog",
      items: [{}, {}],
      blocked: ["item-0", "item-1"],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds the waiting mode when one of the todo items is not blocked", () => {
    const { keepAwake, held } = setUp({
      idleReason: "review_backlog",
      items: [{}, {}],
      blocked: ["item-0"],
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test("holds the waiting mode when the only todo item waits for CI", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      items: [{ kind: "review" }],
      mark: (blocks) => {
        blocks.setWait("item-0", "ci_running");
      },
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test("holds nothing when the only todo item waits for CI and carries another start block", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      items: [{ kind: "review" }],
      blocked: ["item-0"],
      mark: (blocks) => {
        blocks.setWait("item-0", "ci_running");
      },
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds the waiting mode when review is backed up and the only todo item waits for an earlier split item to merge", () => {
    const { keepAwake, held } = setUp({
      idleReason: "review_backlog",
      items: [{}],
      mark: (blocks) => {
        blocks.setWait("item-0", "predecessor_unmerged");
      },
    });

    keepAwake();

    expect(held).toEqual(["waiting"]);
  });

  test("holds nothing when the only todo item waits for an earlier split item to merge and carries another start block", () => {
    const { keepAwake, held } = setUp({
      idleReason: "review_backlog",
      items: [{}],
      blocked: ["item-0"],
      mark: (blocks) => {
        blocks.setWait("item-0", "predecessor_unmerged");
      },
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test.each([
    "investigation_backlog",
    "repository_busy",
    "pull_request_busy",
    "docker_busy",
    "docker_not_ready",
    "docker_login_missing",
    "docker_github_login",
  ] as const)(
    "holds nothing when the only todo item carries another wait (%s)",
    (wait) => {
      const { keepAwake, held } = setUp({
        idleReason: "review_backlog",
        items: [{}],
        mark: (blocks) => {
          blocks.setWait("item-0", wait);
        },
      });

      keepAwake();

      expect(held).toEqual([null]);
    },
  );

  test("holds nothing when the only todo item waits for another setup item", () => {
    const { keepAwake, held } = setUp({
      idleReason: "usage_limited",
      items: [{ kind: "setup" }],
      mark: (blocks) => {
        blocks.set("item-0", {
          reason: "setup_in_progress",
          repository: "acme/web",
        });
      },
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("does not count items in review as items that would proceed", () => {
    const { keepAwake, held } = setUp({
      idleReason: "review_backlog",
      items: [{ status: "in_review" }],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing when auto-run is off", () => {
    const { keepAwake, held } = setUp({
      autoRun: false,
      idleReason: "usage_limited",
      items: [{}],
    });

    keepAwake();

    expect(held).toEqual([null]);
  });

  test("holds nothing while a run is in progress when keeping awake is off", () => {
    const { keepAwake, held } = setUp({ running: true, keepAwake: false });

    keepAwake();

    expect(held).toEqual([null]);
  });
});
