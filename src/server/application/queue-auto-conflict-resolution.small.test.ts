import { describe, expect, test } from "bun:test";

import { marksOf } from "@/server/application/change-request-marks.test-support";
import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import type { InReviewRun } from "@/server/application/ports/run-repository";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  type ChangeRequest,
  type ChangeRequestEntryKind,
  CONFLICT_ENTRY_BODY,
  type NewChangeRequestEntry,
} from "@/server/domain/change-request";
import { AUTOMATED_REVISION_LIMIT } from "@/server/domain/comment-intake";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";

const NOW = new Date("2026-12-10T09:00:00.000Z");
const PUSHED = "a".repeat(40);
const WITHDRAWN_REQUESTED_AT = new Date("2026-12-10T08:00:00.000Z");

function item(
  status: WorkItemStatus,
  kind: WorkItemKind = "feature",
): WorkItem {
  return {
    id: "item-1",
    source: "ui",
    number: 12,
    title: "Add search",
    kind,
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

const ORIGIN: InReviewRun = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-run-1",
  startedAt: NOW,
  startSha: "b".repeat(40),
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
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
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
  pushedSha: PUSHED,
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

type PullRequestFacts = {
  readonly baseRefName: string | null;
  readonly headSha: string | null;
  readonly approved: boolean | null;
  readonly autoMerge: boolean | null;
};

const PULL_REQUEST: PullRequestFacts = {
  baseRefName: "main",
  headSha: PUSHED,
  approved: false,
  autoMerge: false,
};

function entry(
  id: string,
  kind: ChangeRequestEntryKind,
): NewChangeRequestEntry {
  return {
    id,
    kind,
    github: null,
    body:
      kind === "auto_conflict" ? AUTO_CONFLICT_ENTRY_BODY : CONFLICT_ENTRY_BODY,
  };
}

// 実行を始めた依頼。`attempt` は、その実行が push したコミットと、その後に push したかを決める。
function started(
  id: string,
  kind: ChangeRequestEntryKind,
  runId: string,
): ChangeRequest {
  return {
    id,
    workItemId: "item-1",
    originRunId: "run-1",
    entries: [{ ...entry(`entry-of-${id}`, kind), reply: null }],
    requestedAt: NOW,
    runId,
    withdrawnAt: null,
  };
}

type Options = {
  /** タスク。null なら、削除の印を付けたタスクのように、引けない。 */
  readonly stored?: WorkItem | null;
  /** PR を作った実行に、衝突の印が付いているか。省くと付いている。 */
  readonly conflicting?: boolean;
  readonly autoRun?: boolean;
  /** 並んでいる依頼。 */
  readonly queued?: ChangeRequest;
  /** 実行を始めた依頼。新しい順。 */
  readonly startedRequests?: readonly ChangeRequest[];
  /** 人の依頼を挟まない修正の回数の上限。省くと、既定。 */
  readonly automatedRevisionLimit?: number;
  /** ファクトリーが最後に push したコミット。省くと `PUSHED`。 */
  readonly lastPushed?: string | null;
  /** 実行ごとの、push したコミット。 */
  readonly pushedByRun?: Readonly<Record<string, string | null>>;
  /** 実行ごとの、その後に push した実行があるか。 */
  readonly pushedAfter?: Readonly<Record<string, boolean>>;
  /** 人が、ファクトリーが並べた依頼を、実行を始める前に取り下げたか。一番新しい依頼である。 */
  readonly withdrawn?: boolean;
  /** 取り下げた依頼の後に、ファクトリーが push したか。 */
  readonly pushedSinceWithdrawn?: boolean;
  readonly origin?: InReviewRun;
  /** レビューの指摘の扱いが決まっていないか。 */
  readonly reviewHeld?: boolean;
};

function setup(options: Options = {}) {
  const stored =
    options.stored === undefined ? item("in_review") : options.stored;
  const added: NewChangeRequest[] = [];
  const appended: NewChangeRequestEntry[][] = [];
  const nudges = { count: 0 };
  const awaits: [string, boolean][] = [];
  const startedRequests = options.startedRequests ?? [];
  const queue = createQueueAutoConflictResolution({
    workItems: { findById: (id) => (stored?.id === id ? stored : undefined) },
    runs: {
      findById: (id) => {
        const pushedSha = options.pushedByRun?.[id];
        return pushedSha === undefined
          ? undefined
          : { ...ORIGIN, id, pushedSha };
      },
      lastPushedSha: () =>
        options.lastPushed === undefined ? PUSHED : options.lastPushed,
      pushedAfter: (_originRunId, runId) =>
        options.pushedAfter?.[runId] ?? false,
      pushedSince: (_originRunId, at) =>
        at.getTime() === WITHDRAWN_REQUESTED_AT.getTime() &&
        options.pushedSinceWithdrawn === true,
    },
    changeRequests: {
      add: (request) => {
        added.push(request);
      },
      appendToQueued: (_id, entries) => {
        appended.push([...entries]);
        return "none";
      },
      findQueued: () => options.queued,
      findByRunId: (runId) =>
        startedRequests.find((request) => request.runId === runId),
      listMarksByPullRequest: (_id, originRunId) =>
        marksOf(startedRequests, originRunId),
      lastAutomaticAttempt: (originRunId) => {
        // 取り下げた依頼は、実行を始めた依頼より新しいとして返す。
        if (options.withdrawn === true) {
          return { runId: null, requestedAt: WITHDRAWN_REQUESTED_AT };
        }
        const request = startedRequests.find(
          (candidate) =>
            candidate.originRunId === originRunId &&
            candidate.entries.some((entry) => entry.kind === "auto_conflict"),
        );
        return request === undefined
          ? undefined
          : { runId: request.runId, requestedAt: request.requestedAt };
      },
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: options.autoRun ?? true,
        automatedRevisionLimit:
          options.automatedRevisionLimit ?? AUTOMATED_REVISION_LIMIT,
      }),
    },
    conflicts: {
      has: () => options.conflicting ?? true,
      setAwaitsReview: (id, value) => {
        awaits.push([id, value]);
      },
    },
    reviewHold: () => options.reviewHeld ?? false,
    clock: { now: () => NOW },
    idGenerator: { generate: () => "generated" },
    onMayStart: () => {
      nudges.count += 1;
    },
  });
  // 並べたかは、足した依頼で見る。ユースケースは、何も返さない。
  const run = (pullRequest: PullRequestFacts = PULL_REQUEST) => {
    const before = added.length;
    queue(options.origin ?? ORIGIN, pullRequest);
    return added.length > before;
  };
  return { run, added, appended, nudges, awaits };
}

describe("createQueueAutoConflictResolution", () => {
  describe("when every condition holds", () => {
    test("queues one request with one auto_conflict entry, on the run that made the pull request", () => {
      const { run, added } = setup();

      run();

      expect(added).toEqual([
        {
          id: "generated",
          workItemId: "item-1",
          originRunId: "run-1",
          entries: [
            {
              id: "generated",
              kind: "auto_conflict",
              github: null,
              body: AUTO_CONFLICT_ENTRY_BODY,
            },
          ],
          requestedAt: NOW,
        },
      ]);
    });

    test("answers true", () => {
      expect(setup().run()).toBe(true);
    });

    test("asks the start check to run, so that the request does not wait for the next interval", () => {
      const { run, nudges } = setup();

      run();

      expect(nudges.count).toBe(1);
    });
  });

  describe("condition 1: the mark, and an item that can receive change requests", () => {
    test("queues nothing when the pull request is not marked as conflicting", () => {
      const { run, added } = setup({ conflicting: false });

      expect([run(), added]).toEqual([false, []]);
    });

    test("queues nothing for an item that cannot be found, such as a deleted one", () => {
      const { run, added } = setup({ stored: null });

      expect([run(), added]).toEqual([false, []]);
    });

    test.each<[WorkItemStatus]>([
      ["running"],
      ["paused"],
      ["done"],
      ["failed"],
    ])("queues nothing for an item that is %s", (status) => {
      const { run, added } = setup({ stored: item(status) });

      expect([run(), added]).toEqual([false, []]);
    });

    test("queues nothing for a setup item, which cannot receive a change request", () => {
      const { run, added } = setup({ stored: item("in_review", "setup") });

      expect([run(), added]).toEqual([false, []]);
    });
  });

  describe("condition 2: auto run", () => {
    test("queues nothing while auto run is off", () => {
      const { run, added, nudges } = setup({ autoRun: false });

      expect([run(), added, nudges.count]).toEqual([false, [], 0]);
    });
  });

  describe("condition 3: no request is queued", () => {
    test.each<[string, ChangeRequest]>([
      [
        "a request of a human",
        { ...started("queued", "conflict", "x"), runId: null },
      ],
      [
        "a request that the factory queued earlier",
        { ...started("queued", "auto_conflict", "x"), runId: null },
      ],
    ])("adds nothing to %s", (_case, queued) => {
      const { run, added, appended } = setup({ queued });

      expect([run(), added, appended]).toEqual([false, [], []]);
    });
  });

  describe("condition 4: the base of the pull request is the default branch", () => {
    test.each<[string, string | null]>([
      ["another branch", "release"],
      ["unknown", null],
    ])("queues nothing when the base is %s", (_case, baseRefName) => {
      const { run, added } = setup();

      expect([run({ ...PULL_REQUEST, baseRefName }), added]).toEqual([
        false,
        [],
      ]);
    });

    test("queues nothing when the run does not know the default branch", () => {
      const { run, added } = setup({
        origin: { ...ORIGIN, defaultBranch: null },
      });

      expect([run(), added]).toEqual([false, []]);
    });
  });

  describe("condition 5: the head of the pull request is the commit that the factory pushed", () => {
    test("queues nothing when someone else pushed", () => {
      const { run, added } = setup();

      expect([
        run({ ...PULL_REQUEST, headSha: "9".repeat(40) }),
        added,
      ]).toEqual([false, []]);
    });

    test("queues nothing when GitHub did not tell the head", () => {
      const { run, added } = setup();

      expect([run({ ...PULL_REQUEST, headSha: null }), added]).toEqual([
        false,
        [],
      ]);
    });

    test("queues nothing when the factory has no record of its push", () => {
      const { run, added } = setup({ lastPushed: null });

      expect([run(), added]).toEqual([false, []]);
    });
  });

  describe("the review state of the pull request", () => {
    test.each<[string, Partial<PullRequestFacts>]>([
      ["an approved pull request", { approved: true }],
      ["a pull request whose approval cannot be read", { approved: null }],
      ["a pull request with an auto merge", { autoMerge: true }],
      ["a pull request whose auto merge cannot be read", { autoMerge: null }],
    ])("queues nothing for %s", (_case, overrides) => {
      const { run, added, nudges } = setup();

      expect([
        run({ ...PULL_REQUEST, ...overrides }),
        added,
        nudges.count,
      ]).toEqual([false, [], 0]);
    });
  });

  describe("condition 6: the limit of the unattended runs", () => {
    const AUTO_RUNS = Array.from({ length: AUTOMATED_REVISION_LIMIT }, (_, i) =>
      started(`auto-${i}`, "auto_conflict", `run-auto-${i}`),
    );
    // 実行が push したので、条件 7 には当たらない。
    const PUSHED_BY = Object.fromEntries(
      AUTO_RUNS.map((request) => [request.runId ?? "", PUSHED]),
    );

    test("queues nothing once the unattended runs reach the limit", () => {
      const { run, added } = setup({
        startedRequests: AUTO_RUNS,
        pushedByRun: PUSHED_BY,
      });

      expect([run(), added]).toEqual([false, []]);
    });

    test("queues one more under a limit that was raised", () => {
      const { run } = setup({
        startedRequests: AUTO_RUNS,
        pushedByRun: PUSHED_BY,
        automatedRevisionLimit: AUTOMATED_REVISION_LIMIT + 1,
      });

      expect(run()).toBe(true);
    });

    test("counts the runs of the comments of GitHub together with the automatic ones", () => {
      const comments = (id: string): ChangeRequest => ({
        ...started(id, "auto_conflict", `run-${id}`),
        entries: [
          {
            id: `entry-${id}`,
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
              inForeignThread: false,
              commentedAt: NOW,
            },
            body: "Rename.",
            reply: null,
          },
        ],
      });
      const { run, added } = setup({
        startedRequests: [
          started("auto-1", "auto_conflict", "run-auto-1"),
          comments("c2"),
          comments("c1"),
        ],
        pushedByRun: { "run-auto-1": PUSHED },
      });

      expect([run(), added]).toEqual([false, []]);
    });

    test("queues again below the limit", () => {
      const { run } = setup({
        startedRequests: AUTO_RUNS.slice(1),
        pushedByRun: PUSHED_BY,
      });

      expect(run()).toBe(true);
    });

    test("queues again after a request that a human asked for resets the count", () => {
      const { run } = setup({
        startedRequests: [
          started("human", "conflict", "run-human"),
          ...AUTO_RUNS,
        ],
        pushedByRun: PUSHED_BY,
      });

      expect(run()).toBe(true);
    });
  });

  describe("the last condition: the findings of the review are decided", () => {
    test("queues nothing while the review holds the resolution", () => {
      const { run, added } = setup({ reviewHeld: true });

      expect([run(), added]).toEqual([false, []]);
    });

    test("marks that only the review is waited for", () => {
      const { run, awaits } = setup({ reviewHeld: true });

      run();

      expect(awaits).toEqual([["run-1", true]]);
    });

    test.each<[string, Options]>([
      ["it queues", { reviewHeld: false }],
      ["auto run is off", { reviewHeld: true, autoRun: false }],
      ["nothing conflicts", { reviewHeld: true, conflicting: false }],
      ["the item cannot be found", { reviewHeld: true, stored: null }],
      [
        "a request is queued",
        {
          reviewHeld: true,
          queued: { ...started("queued", "conflict", "x"), runId: null },
        },
      ],
      ["the head is not known", { reviewHeld: true, lastPushed: null }],
    ])("removes the mark when %s", (_case, options) => {
      const { run, awaits } = setup(options);

      run();

      expect(awaits).toEqual([["run-1", false]]);
    });
  });

  describe("condition 7: no new attempt after one that pushed nothing", () => {
    const FAILED = started("failed", "auto_conflict", "run-failed");

    test.each<[string, Options]>([
      [
        "failed, canceled or answered without a push",
        { pushedByRun: { "run-failed": null } },
      ],
      ["missing from the runs", { pushedByRun: {} }],
    ])(
      "queues nothing when the last attempt %s and the factory has not pushed since",
      (_case, options) => {
        const { run, added } = setup({
          startedRequests: [FAILED],
          ...options,
        });

        expect([run(), added]).toEqual([false, []]);
      },
    );

    test("queues nothing even when a human asked for a resolution before the attempt", () => {
      const { run, added } = setup({
        startedRequests: [FAILED, started("human", "conflict", "run-human")],
        pushedByRun: { "run-failed": null },
      });

      expect([run(), added]).toEqual([false, []]);
    });

    test("queues again once the factory pushed after the attempt", () => {
      const { run } = setup({
        startedRequests: [FAILED],
        pushedByRun: { "run-failed": null },
        pushedAfter: { "run-failed": true },
      });

      expect(run()).toBe(true);
    });

    test("queues after an attempt that pushed", () => {
      const { run } = setup({
        startedRequests: [FAILED],
        pushedByRun: { "run-failed": "c".repeat(40) },
      });

      expect(run()).toBe(true);
    });

    describe("a request that a person withdrew before it started", () => {
      test("queues nothing again while nothing changed", () => {
        const { run, added } = setup({ withdrawn: true });

        expect([run(), added]).toEqual([false, []]);
      });

      test("queues again once the factory pushed after the request", () => {
        const { run } = setup({ withdrawn: true, pushedSinceWithdrawn: true });

        expect(run()).toBe(true);
      });

      test("is decided by the withdrawn request when a started one is older", () => {
        const { run, added } = setup({
          withdrawn: true,
          startedRequests: [FAILED],
          pushedByRun: { "run-failed": "c".repeat(40) },
        });

        expect([run(), added]).toEqual([false, []]);
      });
    });

    test("is decided by the facts that the store holds, so a server that restarted decides the same", () => {
      const facts: Options = {
        startedRequests: [FAILED],
        pushedByRun: { "run-failed": null },
      };
      const before = setup(facts);
      const afterRestart = setup(facts);

      expect([before.run(), afterRestart.run()]).toEqual([false, false]);
    });
  });
});
