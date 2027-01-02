import { describe, expect, test } from "bun:test";

import { INTERRUPTED_RUN_DETAIL } from "@/server/application/aborted-runs";
import { type Attention, listAttention } from "@/server/application/attention";
import type {
  AnsweredRevision,
  Run,
} from "@/server/application/ports/run-repository";
import type { StartIdleReason } from "@/server/application/start-state";
import type { InputRequest } from "@/server/domain/input-request";
import type { WorkItem } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

const NOW = new Date("2026-12-07T09:00:00.000Z");

const RUN: Run = {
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

function pausedRun(overrides: Partial<Run> = {}): Run {
  return {
    ...RUN,
    result: "paused",
    pauseReason: "ci_files_changed",
    pausedAt: NOW,
    ...overrides,
  };
}

function failedRun(overrides: Partial<Run> = {}): Run {
  return {
    ...RUN,
    result: "failed",
    failureKind: "checks_failed",
    finishedAt: NOW,
    ...overrides,
  };
}

// 人の答えを待っている、開いた止まり。中身は、人の出番の決めに使わない。
function stop(id: string, workItemId: string): InputRequest {
  return {
    id,
    workItemId,
    runId: `run-of-${id}`,
    failureKind: "checks_failed",
    facts: null,
    factsUnreadable: true,
    brief: null,
    agentMessage: null,
    agentMessageTruncated: false,
    askedAt: NOW,
    note: null,
    answeredAt: null,
    answeredEntry: null,
    continuationRunId: null,
    closedAt: null,
  };
}

function workItem(id: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    source: "ui",
    number: 1,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "paused",
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
    ...overrides,
  };
}

type Input = Parameters<typeof listAttention>[0];

function attentionOf(
  input: Partial<Omit<Input, "workItems">> & {
    /** 存在するタスク。既定は、実行が指す `item-1` と `item-2`。 */
    items?: readonly WorkItem[];
    /** 入力待ちの止まりで止まった実行の ID。既定は、なし。 */
    stoppedRunIds?: readonly string[];
    /** タスクごとの、状態の履歴の最後の1行。既定は、履歴なし。 */
    lastChanges?: Readonly<
      Record<string, { reason: StatusChangeReason; runId: string | null }>
    >;
  } = {},
): readonly Attention[] {
  const items = input.items ?? [workItem("item-1"), workItem("item-2")];
  return listAttention({
    idleReason: input.idleReason ?? null,
    inReviewCount: input.inReviewCount ?? 0,
    awaitingInputCount: input.awaitingInputCount ?? 0,
    gateReviewCount: 0,
    inputRequests: input.inputRequests ?? [],
    pausedRuns: input.pausedRuns ?? [],
    stopResumes: input.stopResumes ?? new Map(),
    recentlyFinished: input.recentlyFinished ?? [],
    failedRevisions: input.failedRevisions ?? [],
    reportedRuns: input.reportedRuns ?? [],
    answeredRevisions: input.answeredRevisions ?? [],
    pausedIntakes: input.pausedIntakes ?? [],
    heldReplies: input.heldReplies ?? [],
    conflictingPullRequests: input.conflictingPullRequests ?? [],
    failedCis: input.failedCis ?? [],
    issueChanges: input.issueChanges ?? [],
    mergeProblems: input.mergeProblems ?? [],
    scheduledChecks: input.scheduledChecks ?? [],
    surge: input.surge ?? null,
    newPhones: input.newPhones ?? [],
    stops: {
      findByRunId: (runId) =>
        input.stoppedRunIds?.includes(runId) === true
          ? stop(`input-of-${runId}`, "item-1")
          : undefined,
    },
    workItems: {
      findById: (id) => items.find((item) => item.id === id),
      lastStatusChange: (id) => {
        const last = input.lastChanges?.[id];
        return last === undefined
          ? undefined
          : { from: "awaiting_input", to: "done", entry: null, ...last };
      },
    },
  });
}

describe("listAttention", () => {
  test("lists nothing when nothing needs a person", () => {
    expect(attentionOf()).toEqual([]);
  });

  describe("a stop that waits for input", () => {
    test("lists the stop with the item", () => {
      expect(
        attentionOf({ inputRequests: [stop("input-1", "item-1")] }),
      ).toEqual([
        {
          key: "input:input-1",
          kind: "input_needed",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("lists one entry for each stop", () => {
      const keys = attentionOf({
        inputRequests: [stop("input-1", "item-1"), stop("input-2", "item-2")],
      }).map((attention) => attention.key);

      expect(keys).toEqual(["input:input-1", "input:input-2"]);
    });

    test("keys the entry by the stop so that a second stop of the item is a new entry", () => {
      const keys = attentionOf({
        inputRequests: [stop("input-3", "item-1")],
      }).map((attention) => attention.key);

      expect(keys).toEqual(["input:input-3"]);
    });

    test("lists nothing once the person answered, because the use case hands over only the stops that wait", () => {
      expect(attentionOf({ inputRequests: [] })).toEqual([]);
    });

    test("leaves out the stop of an item that is gone", () => {
      expect(
        attentionOf({
          inputRequests: [stop("input-1", "item-gone")],
        }),
      ).toEqual([]);
    });

    test("lists the stops after the decisions and before the repeated failures", () => {
      expect(
        attentionOf({
          idleReason: "not_logged_in",
          pausedRuns: [pausedRun()],
          inputRequests: [stop("input-1", "item-1")],
          recentlyFinished: [
            failedRun({ id: "run-new" }),
            failedRun({ id: "run-old" }),
          ],
        }).map((attention) => attention.kind),
      ).toEqual([
        "start_blocked",
        "decision_needed",
        "input_needed",
        "repeated_failure",
      ]);
    });
  });

  test("lists the start reasons before the decisions, the repeated failures and the failed change requests", () => {
    expect(
      attentionOf({
        idleReason: "not_logged_in",
        pausedRuns: [pausedRun()],
        recentlyFinished: [
          failedRun({ id: "run-new" }),
          failedRun({ id: "run-old" }),
        ],
        failedRevisions: [
          failedRun({ id: "run-revision", originRunId: "run-0" }),
        ],
      }).map((attention) => attention.kind),
    ).toEqual([
      "start_blocked",
      "decision_needed",
      "repeated_failure",
      "change_request_failed",
    ]);
  });

  describe("a change request that could not be applied", () => {
    const REVISION = failedRun({
      id: "run-revision",
      originRunId: "run-0",
      failureKind: "branch_diverged",
    });

    test("lists the failed revision run of an item in review", () => {
      expect(attentionOf({ failedRevisions: [REVISION] })).toEqual([
        {
          key: "change_request:run-revision",
          kind: "change_request_failed",
          failureKind: "branch_diverged",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("keys the entry by the run so that a newer failure is a new entry", () => {
      const keys = attentionOf({
        failedRevisions: [{ ...REVISION, id: "run-revision-2" }],
      }).map((attention) => attention.key);

      expect(keys).toEqual(["change_request:run-revision-2"]);
    });

    test("lists nothing when no revision run is the latest failure", () => {
      expect(attentionOf({ failedRevisions: [] })).toEqual([]);
    });

    test("skips an item that is gone", () => {
      expect(attentionOf({ failedRevisions: [REVISION], items: [] })).toEqual(
        [],
      );
    });

    test("skips a run that did not fail", () => {
      expect(
        attentionOf({ failedRevisions: [{ ...REVISION, result: "canceled" }] }),
      ).toEqual([]);
    });

    test("does not join the repeated failure of the finished runs", () => {
      expect(
        attentionOf({
          recentlyFinished: [failedRun({ id: "run-new" })],
          failedRevisions: [REVISION],
        }).map((attention) => attention.kind),
      ).toEqual(["change_request_failed"]);
    });
  });

  describe("a change request that was answered without a commit", () => {
    const ANSWERED: AnsweredRevision = {
      run: {
        ...RUN,
        id: "run-revision",
        result: "succeeded",
        originRunId: "run-0",
        finishedAt: NOW,
      },
      reason: "request_answered",
    };

    test("lists an answered request", () => {
      expect(attentionOf({ answeredRevisions: [ANSWERED] })).toEqual([
        {
          key: "change_request:run-revision",
          kind: "change_request_answered",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("lists a declined request as its own kind", () => {
      expect(
        attentionOf({
          answeredRevisions: [{ ...ANSWERED, reason: "request_declined" }],
        }),
      ).toEqual([
        {
          key: "change_request:run-revision",
          kind: "change_request_declined",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("skips an item that is gone", () => {
      expect(attentionOf({ answeredRevisions: [ANSWERED], items: [] })).toEqual(
        [],
      );
    });

    test("lists the answered requests after the failed ones", () => {
      expect(
        attentionOf({
          failedRevisions: [
            failedRun({ id: "run-failed", originRunId: "run-0" }),
          ],
          answeredRevisions: [ANSWERED],
        }).map((attention) => attention.kind),
      ).toEqual(["change_request_failed", "change_request_answered"]);
    });
  });

  describe("a pause of the receipt of GitHub comments", () => {
    const PAUSED = { originRunId: "run-0", workItemId: "item-1" };

    test("lists the item whose receipt was paused", () => {
      expect(attentionOf({ pausedIntakes: [PAUSED] })).toEqual([
        {
          key: "comment_intake:run-0",
          kind: "comment_intake_paused",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("keys the entry by the run that created the pull request", () => {
      expect(
        attentionOf({
          pausedIntakes: [{ ...PAUSED, originRunId: "run-9" }],
        }).map((attention) => attention.key),
      ).toEqual(["comment_intake:run-9"]);
    });

    test("skips an item that is gone", () => {
      expect(attentionOf({ pausedIntakes: [PAUSED], items: [] })).toEqual([]);
    });

    test("lists the pauses after the answered change requests", () => {
      expect(
        attentionOf({
          pausedIntakes: [PAUSED],
          answeredRevisions: [
            {
              run: {
                ...RUN,
                id: "run-revision",
                result: "succeeded",
                originRunId: "run-0",
                finishedAt: NOW,
              },
              reason: "request_answered",
            },
          ],
        }).map((attention) => attention.kind),
      ).toEqual(["change_request_answered", "comment_intake_paused"]);
    });
  });

  describe("a reply that was held", () => {
    const HELD = { runId: "run-revision", workItemId: "item-1" };

    test("lists the item with a held reply", () => {
      expect(attentionOf({ heldReplies: [HELD] })).toEqual([
        {
          key: "reply_held:run-revision",
          kind: "reply_held",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("keys the entry by the revision run", () => {
      expect(
        attentionOf({
          heldReplies: [{ ...HELD, runId: "run-9" }],
        }).map((attention) => attention.key),
      ).toEqual(["reply_held:run-9"]);
    });

    test("skips an item that is gone", () => {
      expect(attentionOf({ heldReplies: [HELD], items: [] })).toEqual([]);
    });

    test("lists the held replies after the paused receipts", () => {
      expect(
        attentionOf({
          heldReplies: [HELD],
          pausedIntakes: [{ originRunId: "run-0", workItemId: "item-1" }],
        }).map((attention) => attention.kind),
      ).toEqual(["comment_intake_paused", "reply_held"]);
    });
  });

  describe("a pull request that conflicts with the default branch", () => {
    const CONFLICTING = { originRunId: "run-0", workItemId: "item-1" };

    test("lists the item whose pull request conflicts", () => {
      expect(attentionOf({ conflictingPullRequests: [CONFLICTING] })).toEqual([
        {
          key: "pull_request_conflicting:run-0",
          kind: "pull_request_conflicting",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("keys the entry by the run that created the pull request", () => {
      expect(
        attentionOf({
          conflictingPullRequests: [{ ...CONFLICTING, originRunId: "run-9" }],
        }).map((attention) => attention.key),
      ).toEqual(["pull_request_conflicting:run-9"]);
    });

    test("skips an item that is gone", () => {
      expect(
        attentionOf({ conflictingPullRequests: [CONFLICTING], items: [] }),
      ).toEqual([]);
    });

    test("lists the conflicts after the held replies", () => {
      expect(
        attentionOf({
          conflictingPullRequests: [CONFLICTING],
          heldReplies: [{ runId: "run-revision", workItemId: "item-1" }],
        }).map((attention) => attention.kind),
      ).toEqual(["reply_held", "pull_request_conflicting"]);
    });
  });

  describe("a pull request whose CI failed", () => {
    const FAILED = {
      originRunId: "run-0",
      workItemId: "item-1",
      headSha: "a".repeat(40),
      cause: "undecided",
      reason: "cause_undecided",
      detectedAt: new Date(1_000),
    } as const;

    test("lists the item with the codes of the cause and the reason", () => {
      expect(attentionOf({ failedCis: [FAILED] })).toEqual([
        {
          key: `pull_request_ci_failed:run-0:${"a".repeat(40)}:1000`,
          kind: "pull_request_ci_failed",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
          cause: "undecided",
          reason: "cause_undecided",
        },
      ]);
    });

    test("keeps the key while the same head stays failed", () => {
      const keys = [
        { ...FAILED, cause: null, reason: "auto_run_off" } as const,
        FAILED,
      ].map((failure) => attentionOf({ failedCis: [failure] })[0]?.key);

      expect(keys[0]).toBe(keys[1]);
    });

    test("skips an item that is gone", () => {
      expect(attentionOf({ failedCis: [FAILED], items: [] })).toEqual([]);
    });
  });

  describe("a start that a person must unblock", () => {
    test.each([
      "not_logged_in",
      "login_expired",
      "codex_not_logged_in",
      "gh_not_logged_in",
      "leak_scanner_missing",
      "gh_missing",
      "gh_unexpected",
      "gh_token_rejected",
    ] as const)("lists the reason (%s)", (reason) => {
      expect(attentionOf({ idleReason: reason })).toEqual([
        { key: `idle:${reason}`, kind: "start_blocked", reason },
      ]);
    });

    test.each([
      "held",
      "auto_run_off",
      "busy",
      "usage_limited",
      "usage_threshold",
      "gh_timeout",
      "gh_network",
      "gh_rate_limited",
      "nothing_to_start",
    ] as const satisfies readonly StartIdleReason[])(
      "lists nothing for a reason that needs no person (%s)",
      (idleReason) => {
        expect(attentionOf({ idleReason })).toEqual([]);
      },
    );
  });

  test("lists a full review backlog", () => {
    expect(
      attentionOf({ idleReason: "review_backlog", inReviewCount: 3 }),
    ).toEqual([
      {
        key: "idle:review_backlog",
        kind: "review_backlog",
        inReviewCount: 3,
        awaitingInputCount: 0,
        gateReviewCount: 0,
      },
    ]);
  });

  test("tells the stops that wait for input in a full review backlog", () => {
    expect(
      attentionOf({
        idleReason: "review_backlog",
        inReviewCount: 2,
        awaitingInputCount: 1,
        gateReviewCount: 0,
      }),
    ).toEqual([
      {
        key: "idle:review_backlog",
        kind: "review_backlog",
        inReviewCount: 2,
        awaitingInputCount: 1,
        gateReviewCount: 0,
      },
    ]);
  });

  describe("a paused item that waits for an approval", () => {
    test("lists the run paused for a change of the CI files", () => {
      const run = pausedRun({ id: "run-9", pauseReason: "ci_files_changed" });

      expect(attentionOf({ pausedRuns: [run] })).toEqual([
        {
          key: "paused:run-9",
          kind: "decision_needed",
          reason: "ci_files_changed",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("lists the run paused at the gate after the design", () => {
      const run = pausedRun({ id: "run-8", pauseReason: "design_review" });

      expect(attentionOf({ pausedRuns: [run] })).toEqual([
        {
          key: "paused:run-8",
          kind: "decision_needed",
          reason: "design_review",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("lists the run that the factory gave up resuming by itself", () => {
      const run = pausedRun({ id: "run-7", pauseReason: "factory_stopped" });

      expect(
        attentionOf({
          pausedRuns: [run],
          stopResumes: new Map([["run-7", "gave_up"]]),
        }),
      ).toEqual([
        {
          key: "paused:run-7",
          kind: "decision_needed",
          reason: "factory_stopped",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 1,
        },
      ]);
    });

    test("leaves out the stopped run that the factory resumes by itself", () => {
      const run = pausedRun({ id: "run-7", pauseReason: "factory_stopped" });

      expect(
        attentionOf({
          pausedRuns: [run],
          stopResumes: new Map([["run-7", "will_resume"]]),
        }),
      ).toEqual([]);
    });

    test("leaves out the stopped run that waits because auto-run is off", () => {
      const run = pausedRun({ pauseReason: "factory_stopped" });

      expect(attentionOf({ pausedRuns: [run] })).toEqual([]);
    });

    test("drops the run paused at the gate once the approval asked to resume", () => {
      const run = pausedRun({
        pauseReason: "design_review",
        resumeRequestedAt: NOW,
      });

      expect(attentionOf({ pausedRuns: [run] })).toEqual([]);
    });

    test.each([
      ["a pause by the user", { pauseReason: "user" }],
      ["the factory stopping", { pauseReason: "factory_stopped" }],
      ["the usage limit", { pauseReason: "usage_limit" }],
      ["a resume that was already asked for", { resumeRequestedAt: NOW }],
    ] as const)("leaves out %s", (_case, overrides) => {
      const run = pausedRun(overrides);

      expect(attentionOf({ pausedRuns: [run] })).toEqual([]);
    });

    test("leaves out a run whose work item is gone", () => {
      const run = pausedRun();

      expect(attentionOf({ pausedRuns: [run], items: [] })).toEqual([]);
    });

    test("lists one entry per run", () => {
      const runs = [
        pausedRun({ id: "run-a", workItemId: "item-1" }),
        pausedRun({ id: "run-b", workItemId: "item-2" }),
      ];

      const keys = attentionOf({ pausedRuns: runs }).map((entry) => entry.key);

      expect(keys).toEqual(["paused:run-a", "paused:run-b"]);
    });
  });

  describe("the same failure twice in a row", () => {
    test("lists the failure that the two latest runs share", () => {
      const runs = [
        failedRun({ id: "run-new", workItemId: "item-2" }),
        failedRun({ id: "run-old", workItemId: "item-1" }),
      ];

      expect(attentionOf({ recentlyFinished: runs })).toEqual([
        {
          key: "failures:run-new",
          kind: "repeated_failure",
          failureKind: "checks_failed",
          stopped: false,
          workItemId: "item-2",
          title: "Title of item-2",
          workItemNumber: 1,
        },
      ]);
    });

    describe("a stop that waits for input", () => {
      const runs = [
        failedRun({ id: "run-new", failureKind: "no_commits" }),
        failedRun({ id: "run-old", failureKind: "no_commits" }),
      ];

      test("marks the entry as stopped when both runs stopped for input", () => {
        expect(
          attentionOf({
            recentlyFinished: runs,
            stoppedRunIds: ["run-new", "run-old"],
          }),
        ).toMatchObject([{ kind: "repeated_failure", stopped: true }]);
      });

      test.each([
        ["only the newer run stopped", ["run-new"]],
        ["only the older run stopped", ["run-old"]],
        ["neither run stopped", []],
      ])(
        "does not mark the entry as stopped when %s",
        (_case, stoppedRunIds) => {
          expect(
            attentionOf({ recentlyFinished: runs, stoppedRunIds }),
          ).toMatchObject([{ kind: "repeated_failure", stopped: false }]);
        },
      );
    });

    test("lists nothing when the failures differ", () => {
      const runs = [
        failedRun({ id: "run-new" }),
        failedRun({ id: "run-old", failureKind: "agent_error" }),
      ];

      expect(attentionOf({ recentlyFinished: runs })).toEqual([]);
    });

    test.each([
      [
        "the newer run succeeded",
        [{ result: "succeeded", failureKind: null }, {}],
      ],
      [
        "the older run succeeded",
        [{}, { result: "succeeded", failureKind: null }],
      ],
      [
        "the newer run was canceled",
        [{ result: "canceled", failureKind: null }, {}],
      ],
    ] as const)("lists nothing when %s", (_case, overrides) => {
      const runs = overrides.map((change, index) =>
        failedRun({ id: `run-${index}`, ...change }),
      );

      expect(attentionOf({ recentlyFinished: runs })).toEqual([]);
    });

    test("lists nothing with only one finished run", () => {
      expect(attentionOf({ recentlyFinished: [failedRun()] })).toEqual([]);
    });

    test("lists nothing when the newer run's work item is gone", () => {
      const runs = [failedRun({ id: "run-new" }), failedRun({ id: "run-old" })];

      expect(attentionOf({ recentlyFinished: runs, items: [] })).toEqual([]);
    });

    describe("a stop that a person completed without a change", () => {
      const DONE = [workItem("item-1", { status: "done" }), workItem("item-2")];
      const ACCEPTED = {
        "item-1": { reason: "no_change_needed", runId: "run-accepted" },
      } as const;

      test.each([
        [
          "the newer run",
          [
            failedRun({ id: "run-accepted", workItemId: "item-1" }),
            failedRun({ id: "run-old", workItemId: "item-2" }),
          ],
        ],
        [
          "the older run",
          [
            failedRun({ id: "run-new", workItemId: "item-2" }),
            failedRun({ id: "run-accepted", workItemId: "item-1" }),
          ],
        ],
      ])("breaks the repetition when it is %s", (_case, runs) => {
        expect(
          attentionOf({
            recentlyFinished: runs,
            items: DONE,
            lastChanges: ACCEPTED,
          }),
        ).toEqual([]);
      });

      test("does not slide the window to the earlier runs, so that no old notice comes back", () => {
        const runs = [
          failedRun({ id: "run-accepted", workItemId: "item-1" }),
          failedRun({ id: "run-new", workItemId: "item-2" }),
          failedRun({ id: "run-old", workItemId: "item-2" }),
        ];

        expect(
          attentionOf({
            recentlyFinished: runs,
            items: DONE,
            lastChanges: ACCEPTED,
          }),
        ).toEqual([]);
      });

      test("lists the pair that does not include the run of the stop", () => {
        const runs = [
          failedRun({ id: "run-new", workItemId: "item-2" }),
          failedRun({ id: "run-old", workItemId: "item-2" }),
          failedRun({ id: "run-accepted", workItemId: "item-1" }),
        ];

        expect(
          attentionOf({
            recentlyFinished: runs,
            items: DONE,
            lastChanges: ACCEPTED,
          }),
        ).toMatchObject([{ key: "failures:run-new" }]);
      });

      test.each([
        [
          "the item is not done",
          [workItem("item-1"), workItem("item-2")],
          ACCEPTED,
        ],
        [
          "the item was completed for another reason",
          DONE,
          { "item-1": { reason: "confirmed", runId: "run-accepted" } },
        ],
        [
          "the item was completed after another run",
          DONE,
          { "item-1": { reason: "no_change_needed", runId: "run-other" } },
        ],
        ["the item has no history", DONE, {}],
      ] as const)(
        "still counts the run when %s",
        (_case, items, lastChanges) => {
          const runs = [
            failedRun({ id: "run-accepted", workItemId: "item-1" }),
            failedRun({ id: "run-old", workItemId: "item-2" }),
          ];

          expect(
            attentionOf({ recentlyFinished: runs, items, lastChanges }),
          ).toMatchObject([{ key: "failures:run-accepted" }]);
        },
      );
    });

    test("skips a run that the factory aborted when it pairs the failures", () => {
      const runs = [
        failedRun({
          id: "run-aborted",
          failureKind: "agent_error",
          failureDetail: INTERRUPTED_RUN_DETAIL,
        }),
        failedRun({ id: "run-new" }),
        failedRun({ id: "run-old" }),
      ];

      expect(attentionOf({ recentlyFinished: runs })).toMatchObject([
        { key: "failures:run-new" },
      ]);
    });

    test("does not pair a failure with a run that the factory aborted", () => {
      const runs = [
        failedRun({ id: "run-new", failureKind: "agent_error" }),
        failedRun({
          id: "run-aborted",
          failureKind: "agent_error",
          failureDetail: INTERRUPTED_RUN_DETAIL,
        }),
        failedRun({ id: "run-old", failureKind: "checks_failed" }),
      ];

      expect(attentionOf({ recentlyFinished: runs })).toEqual([]);
    });

    test("lists nothing when the two runs that the factory aborted are the only ones", () => {
      const aborted = failedRun({
        failureKind: "agent_error",
        failureDetail: INTERRUPTED_RUN_DETAIL,
      });

      expect(
        attentionOf({
          recentlyFinished: [aborted, { ...aborted, id: "run-2" }],
        }),
      ).toEqual([]);
    });
  });

  test("lists the start first, then the decisions, then the failures", () => {
    const kinds = attentionOf({
      idleReason: "gh_missing",
      pausedRuns: [pausedRun()],
      recentlyFinished: [failedRun({ id: "a" }), failedRun({ id: "b" })],
    }).map((entry) => entry.kind);

    expect(kinds).toEqual([
      "start_blocked",
      "decision_needed",
      "repeated_failure",
    ]);
  });
});

describe("a reported investigation", () => {
  const reportedRun = (overrides: Partial<Run> = {}): Run => ({
    ...RUN,
    id: "run-reported",
    result: "succeeded",
    ...overrides,
  });

  test("lists the investigation with the title of the item and the id of the run in the key", () => {
    expect(attentionOf({ reportedRuns: [reportedRun()] })).toEqual([
      {
        key: "investigation_reported:run-reported",
        kind: "investigation_reported",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 1,
      },
    ]);
  });

  test("lists the review of a review item as another kind, with the id of the run in the key", () => {
    expect(
      attentionOf({
        reportedRuns: [reportedRun()],
        items: [{ ...workItem("item-1"), kind: "review" }],
      }),
    ).toEqual([
      {
        key: "review_reported:run-reported",
        kind: "review_reported",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 1,
      },
    ]);
  });

  test("does not carry anything of the report", () => {
    const [entry] = attentionOf({
      reportedRuns: [
        reportedRun({
          report: {
            overview: "secret overview",
            conclusion: "secret conclusion",
            confidence: "low",
            confidenceReason: "secret reason",
            findings: [],
            scope: ["secret scope"],
            unverified: [],
            nextSteps: [],
            unstructured: false,
            truncated: false,
          },
        }),
      ],
    });

    expect(JSON.stringify(entry)).not.toMatch(/secret (overview|conclusion)/);
  });

  test("skips a run whose item is gone", () => {
    expect(attentionOf({ reportedRuns: [reportedRun()], items: [] })).toEqual(
      [],
    );
  });

  test("lists the reported investigations after the other kinds", () => {
    const kinds = attentionOf({
      idleReason: "gh_missing",
      reportedRuns: [reportedRun()],
    }).map((entry) => entry.kind);

    expect(kinds).toEqual(["start_blocked", "investigation_reported"]);
  });
});

describe("a change of the Issue that the item came from", () => {
  const CHANGED = {
    workItemId: "item-1",
    changes: {
      bodyEditedAt: NOW,
      newComments: 2,
      latestAt: NOW,
    },
    since: new Date("2026-12-07T08:00:00.000Z"),
  };

  test("lists the item with its title and what changed", () => {
    expect(attentionOf({ issueChanges: [CHANGED] })).toEqual([
      {
        key: "issue_changed:item-1:1796630400000",
        kind: "issue_changed",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 1,
        bodyEdited: true,
        newComments: 2,
      },
    ]);
  });

  test("says that the body was not edited when only comments came", () => {
    const [entry] = attentionOf({
      issueChanges: [
        {
          ...CHANGED,
          changes: { ...CHANGED.changes, bodyEditedAt: null },
        },
      ],
    });

    expect(entry).toMatchObject({ bodyEdited: false, newComments: 2 });
  });

  test("keys the entry by the item and the starting point of the watch", () => {
    const [entry] = attentionOf({ issueChanges: [CHANGED] });

    expect(entry?.key).toBe("issue_changed:item-1:1796630400000");
  });

  test("changes the key once the starting point moved, which an acknowledge does", () => {
    const [entry] = attentionOf({
      issueChanges: [
        { ...CHANGED, since: new Date("2026-12-07T08:30:00.000Z") },
      ],
    });

    expect(entry?.key).toBe("issue_changed:item-1:1796632200000");
  });

  test("keeps the key when the starting point is the same, so a newer change does not notify again", () => {
    const first = attentionOf({ issueChanges: [CHANGED] });
    const later = attentionOf({
      issueChanges: [
        {
          ...CHANGED,
          changes: {
            ...CHANGED.changes,
            newComments: 5,
            latestAt: new Date("2026-12-08T09:00:00.000Z"),
          },
        },
      ],
    });

    expect(later.map((entry) => entry.key)).toEqual(
      first.map((entry) => entry.key),
    );
  });

  test("gives the same entries on every round", () => {
    expect(attentionOf({ issueChanges: [CHANGED] })).toEqual(
      attentionOf({ issueChanges: [CHANGED] }),
    );
  });

  test("lists one entry for each item", () => {
    expect(
      attentionOf({
        issueChanges: [CHANGED, { ...CHANGED, workItemId: "item-2" }],
      }).map((entry) => entry.key),
    ).toEqual([
      "issue_changed:item-1:1796630400000",
      "issue_changed:item-2:1796630400000",
    ]);
  });

  test("lists nothing when no change is pending", () => {
    expect(attentionOf({ issueChanges: [] })).toEqual([]);
  });

  test("skips an item that is gone", () => {
    expect(attentionOf({ issueChanges: [CHANGED], items: [] })).toEqual([]);
  });

  test("carries only the item and the counts, not the text of the Issue", () => {
    const [entry] = attentionOf({ issueChanges: [CHANGED] });

    expect(Object.keys(entry ?? {}).sort()).toEqual([
      "bodyEdited",
      "key",
      "kind",
      "newComments",
      "title",
      "workItemId",
      "workItemNumber",
    ]);
  });

  test("lists the changes after the reported results, last of all", () => {
    const kinds = attentionOf({
      idleReason: "gh_missing",
      conflictingPullRequests: [{ originRunId: "run-0", workItemId: "item-1" }],
      reportedRuns: [{ ...RUN, id: "run-reported", result: "succeeded" }],
      issueChanges: [CHANGED],
    }).map((entry) => entry.kind);

    expect(kinds).toEqual([
      "start_blocked",
      "pull_request_conflicting",
      "investigation_reported",
      "issue_changed",
    ]);
  });
});

describe("a scheduled check that stopped", () => {
  const CHECK = {
    id: "check-1",
    productId: "product-1",
    repository: "acme/web",
    name: "audit",
    block: { reason: "command_changed", since: NOW },
  } as const;

  test("lists the check with its name and why it stopped", () => {
    expect(attentionOf({ scheduledChecks: [CHECK] })).toEqual([
      {
        key: `scheduled_check:check-1:command_changed:${NOW.getTime()}`,
        kind: "scheduled_check_stopped",
        reason: "command_changed",
        productId: "product-1",
        repository: "acme/web",
        name: "audit",
      },
    ]);
  });

  test("lists nothing for a check that runs", () => {
    expect(
      attentionOf({ scheduledChecks: [{ ...CHECK, block: null }] }),
    ).toEqual([]);
  });

  test("changes the key when it stops for another reason or again", () => {
    const keys = [
      CHECK.block,
      { reason: "config_invalid", since: NOW } as const,
      {
        reason: "command_changed",
        since: new Date(NOW.getTime() + 1),
      } as const,
    ].flatMap((block) =>
      attentionOf({ scheduledChecks: [{ ...CHECK, block }] }).map(
        ({ key }) => key,
      ),
    );

    expect(new Set(keys).size).toBe(3);
  });
});

describe("a problem after the merge of a pull request", () => {
  const PROBLEM = {
    runId: "run-1",
    workItemId: "item-1",
    problem: "ci_failed",
  } as const;

  test("lists the item with its title and the problem", () => {
    expect(attentionOf({ mergeProblems: [PROBLEM] })).toEqual([
      {
        key: "post_merge:run-1:ci_failed",
        kind: "post_merge_problem",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 1,
        problem: "ci_failed",
      },
    ]);
  });

  test("changes the key when a CI that did not finish fails, so it notifies again", () => {
    const pending = attentionOf({
      mergeProblems: [{ ...PROBLEM, problem: "ci_pending" }],
    });

    expect(pending.map((entry) => entry.key)).toEqual([
      "post_merge:run-1:ci_pending",
    ]);
  });

  test("keeps the key on every round while the problem stays", () => {
    expect(attentionOf({ mergeProblems: [PROBLEM] })).toEqual(
      attentionOf({ mergeProblems: [PROBLEM] }),
    );
  });

  test("lists nothing when no problem is pending", () => {
    expect(attentionOf({ mergeProblems: [] })).toEqual([]);
  });

  test("skips an item that is gone", () => {
    expect(attentionOf({ mergeProblems: [PROBLEM], items: [] })).toEqual([]);
  });

  test("carries only the item and the problem, not the log of the CI", () => {
    const [entry] = attentionOf({ mergeProblems: [PROBLEM] });

    expect(Object.keys(entry ?? {}).sort()).toEqual([
      "key",
      "kind",
      "problem",
      "title",
      "workItemId",
      "workItemNumber",
    ]);
  });

  test("lists the problems after the reported results and before the Issue changes", () => {
    const kinds = attentionOf({
      reportedRuns: [{ ...RUN, id: "run-reported", result: "succeeded" }],
      mergeProblems: [PROBLEM],
      issueChanges: [
        {
          workItemId: "item-2",
          changes: { bodyEditedAt: NOW, newComments: 0, latestAt: NOW },
          since: NOW,
        },
      ],
    }).map((entry) => entry.kind);

    expect(kinds).toEqual([
      "investigation_reported",
      "post_merge_problem",
      "issue_changed",
    ]);
  });
});

describe("a surge of internal errors", () => {
  test("changes the key with the surge, so that the next one notifies again", () => {
    const next = new Date(NOW.getTime() + 1);

    expect(
      [NOW, NOW, next].map(
        (startedAt) => attentionOf({ surge: { startedAt } })[0]?.key,
      ),
    ).toEqual([
      `internal_error_surge:${NOW.getTime()}`,
      `internal_error_surge:${NOW.getTime()}`,
      `internal_error_surge:${next.getTime()}`,
    ]);
  });

  test("comes after what stopped and before the problems after a merge", () => {
    const kinds = attentionOf({
      reportedRuns: [{ ...RUN, id: "run-reported", result: "succeeded" }],
      surge: { startedAt: NOW },
      mergeProblems: [
        { runId: "run-1", workItemId: "item-1", problem: "ci_failed" },
      ],
    }).map((entry) => entry.kind);

    expect(kinds).toEqual([
      "investigation_reported",
      "internal_error_surge",
      "post_merge_problem",
    ]);
  });
});

describe("a phone that was registered", () => {
  test("is told once for each phone, by its name", () => {
    const newPhones = [
      { id: "p1", name: "iPhone" },
      { id: "p2", name: "iPad" },
    ];

    expect(attentionOf({ newPhones })).toEqual([
      { key: "phone_registered:p1", kind: "phone_registered", name: "iPhone" },
      { key: "phone_registered:p2", kind: "phone_registered", name: "iPad" },
    ]);
  });
});
