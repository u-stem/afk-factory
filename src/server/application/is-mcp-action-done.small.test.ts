import { describe, expect, test } from "bun:test";

import {
  createIsMcpActionDone,
  type RepeatableAction,
} from "@/server/application/is-mcp-action-done";
import type { LeftoverDecision } from "@/server/application/ports/issue-leftover-store";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { InputRequest } from "@/server/domain/input-request";
import type { CloseReason, PauseReason } from "@/server/domain/run";
import {
  DESCRIPTION_MAX_LENGTH,
  type WorkItemSource,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

// PR を作った実行。閉じていない。
const OPENING_RUN = {
  id: "run-1",
  prNumber: 7,
  closeReason: null,
  closeEntry: null,
  pauseReason: null,
  resumeRequestedAt: null,
  heldSha: null,
  pushAllowedSha: null,
  pushAllowedEntry: null,
} as const;

type State = {
  /** undefined なら、タスクがないか消してある。 */
  readonly status?: WorkItemStatus | undefined;
  readonly pauseReason?: PauseReason | null;
  readonly resumeRequestedAt?: Date | null;
  readonly lastReason?: StatusChangeReason;
};

function done(action: RepeatableAction, state: State): boolean {
  const { status, pauseReason = null, resumeRequestedAt = null } = state;
  const isDone = createIsMcpActionDone({
    inputRequests: { listByWorkItem: () => [] },
    closures: { findByWorkItem: () => undefined },
    workItems: {
      findById: () =>
        status === undefined ? undefined : { status, source: "ui" },
      lastStatusChange: () =>
        state.lastReason === undefined
          ? undefined
          : {
              from: "canceled",
              to: "paused",
              entry: null,
              reason: state.lastReason,
              runId: null,
            },
    },
    leftovers: { decisionOf: () => undefined },
    runs: {
      listByWorkItem: () => [
        { ...OPENING_RUN, pauseReason, resumeRequestedAt },
      ],
      closedPullRequestRunIds: () => new Set(),
    },
  });
  return isDone(action, "item-1");
}

describe("createIsMcpActionDone", () => {
  test.each<[RepeatableAction, WorkItemStatus]>([
    ["hold", "on_hold"],
    ["release", "todo"],
    ["resume", "running"],
    ["cancel", "canceled"],
  ])("takes %s as done when the item is %s", (action, status) => {
    expect(done(action, { status })).toBe(true);
  });

  test.each<[RepeatableAction, WorkItemStatus]>([
    ["hold", "running"],
    ["release", "on_hold"],
    ["resume", "paused"],
    ["cancel", "in_review"],
  ])("does not take %s as done when the item is %s", (action, status) => {
    expect(done(action, { status })).toBe(false);
  });

  test("takes pause as done when the user paused the item", () => {
    expect(done("pause", { status: "paused", pauseReason: "user" })).toBe(true);
  });

  // ファクトリーが止めた一時停止は、ひとりでに再開しうる。止まったとは言えない。
  test("does not take pause as done when the factory paused the item", () => {
    expect(
      done("pause", { status: "paused", pauseReason: "usage_limit" }),
    ).toBe(false);
  });

  test("does not take pause as done once a resume was asked for", () => {
    expect(
      done("pause", {
        status: "paused",
        pauseReason: "user",
        resumeRequestedAt: new Date(0),
      }),
    ).toBe(false);
  });

  test("does not take pause as done for an item that is not paused", () => {
    expect(done("pause", { status: "todo", pauseReason: "user" })).toBe(false);
  });

  test("takes uncancel as done when the last change undid a cancel", () => {
    expect(
      done("uncancel", { status: "paused", lastReason: "undo_cancel" }),
    ).toBe(true);
  });

  test("does not take uncancel as done for an item that was not canceled", () => {
    expect(done("uncancel", { status: "paused", lastReason: "pause" })).toBe(
      false,
    );
  });

  test("does not take uncancel as done for an item without a history", () => {
    expect(done("uncancel", { status: "todo" })).toBe(false);
  });

  test("takes nothing as done for an item that is gone", () => {
    expect(done("hold", {})).toBe(false);
  });
});

describe("createIsMcpActionDone for an operation on what was read", () => {
  type State = {
    readonly status?: WorkItemStatus;
    readonly source?: WorkItemSource;
    readonly last?: {
      readonly reason: StatusChangeReason;
      readonly runId: string;
    };
    readonly stop?: Partial<InputRequest>;
    /** 指した止まりより後の止まり。省くと、ない。 */
    readonly newer?: Partial<InputRequest>;
    readonly closure?: boolean;
  };

  const STOP: InputRequest = {
    id: "stop-1",
    workItemId: "item-1",
    runId: "run-1",
    failureKind: "checks_failed",
    facts: null,
    factsUnreadable: false,
    brief: null,
    agentMessage: null,
    agentMessageTruncated: false,
    askedAt: new Date(0),
    note: "Use B.",
    answeredAt: new Date(1),
    answeredEntry: "mcp",
    continuationRunId: null,
    closedAt: null,
  };

  function isDone(action: RepeatableAction, state: State = {}) {
    const done = createIsMcpActionDone({
      workItems: {
        findById: () => ({
          status: state.status ?? "done",
          source: state.source ?? "ui",
        }),
        lastStatusChange: () =>
          state.last === undefined
            ? undefined
            : {
                from: "reported",
                to: "done",
                entry: "mcp",
                ...state.last,
              },
      },
      runs: {
        listByWorkItem: () => [],
        closedPullRequestRunIds: () => new Set(),
      },
      leftovers: { decisionOf: () => undefined },
      inputRequests: {
        listByWorkItem: () => [
          ...(state.newer === undefined ? [] : [{ ...STOP, ...state.newer }]),
          { ...STOP, ...state.stop },
        ],
      },
      closures: {
        findByWorkItem: () =>
          state.closure === true
            ? {
                requestedAt: new Date(0),
                commentedAt: null,
                closedAt: null,
                gaveUpAt: null,
              }
            : undefined,
      },
    });
    return done(action, "item-1");
  }

  const CONFIRM = { kind: "confirm", runId: "run-1" } as const;
  const CONFIRMED = { reason: "confirmed", runId: "run-1" } as const;

  test.each<[string, State, boolean]>([
    ["the same run was confirmed", { last: CONFIRMED }, true],
    [
      "another run was confirmed",
      { last: { reason: "confirmed", runId: "run-2" } },
      false,
    ],
    ["the item is not done", { last: CONFIRMED, status: "reported" }, false],
    ["the item has no history", {}, false],
  ])("answers a confirmation when %s", (_case, state, expected) => {
    expect(isDone(CONFIRM, state)).toBe(expected);
  });

  const CONTINUE = {
    kind: "continue",
    inputRequestId: "stop-1",
    note: " Use B. ",
  } as const;

  test.each<[string, Partial<InputRequest>, boolean]>([
    ["the same note was given", {}, true],
    ["another note was given", { note: "Use C." }, false],
    ["the stop is not answered", { answeredAt: null }, false],
    ["the stop was closed by a retry", { closedAt: new Date(2) }, false],
    ["the stop is another", { id: "stop-2" }, false],
  ])("answers a continue when %s", (_case, stop, expected) => {
    expect(isDone(CONTINUE, { stop })).toBe(expected);
  });

  test.each<[string, State]>([
    ["a newer stop came after it", { newer: { id: "stop-2" } }],
    ["the item went back to the queue", { status: "todo" }],
  ])("does not answer a continue with success when %s", (_case, state) => {
    expect(isDone(CONTINUE, { status: "running", ...state })).toBe(false);
  });

  test("does not take a note over the limit as given", () => {
    expect(
      isDone({ ...CONTINUE, note: "a".repeat(DESCRIPTION_MAX_LENGTH + 1) }),
    ).toBe(false);
  });

  const COMPLETED = { reason: "no_change_needed", runId: "run-1" } as const;

  test.each<[string, boolean, State, boolean]>([
    ["the stop was completed", false, { last: COMPLETED }, true],
    [
      "another stop was completed",
      false,
      { last: { reason: "no_change_needed", runId: "run-2" } },
      false,
    ],
    ["the item was confirmed instead", false, { last: CONFIRMED }, false],
    [
      "the Issue closes as asked",
      true,
      { last: COMPLETED, source: "github_issue", closure: true },
      true,
    ],
    [
      "the Issue was left open, against what is asked",
      true,
      { last: COMPLETED, source: "github_issue" },
      false,
    ],
    [
      "the Issue closes, against what is asked",
      false,
      { last: COMPLETED, source: "github_issue", closure: true },
      false,
    ],
    ["the item did not come from an Issue", true, { last: COMPLETED }, true],
  ])(
    "answers a completion without a change when %s",
    (_case, closeIssue, state, expected) => {
      expect(
        isDone(
          {
            kind: "complete_without_change",
            inputRequestId: "stop-1",
            closeIssue,
          },
          state,
        ),
      ).toBe(expected);
    },
  );
});

describe("createIsMcpActionDone for a pull request closed over MCP", () => {
  type Closed = {
    readonly status?: WorkItemStatus;
    readonly prNumber?: number;
    readonly closeReason?: CloseReason | null;
    readonly closeEntry?: DecisionEntry | null;
    readonly closedRunIds?: readonly string[];
  };

  const CANCEL = {
    kind: "close_pull_request",
    prNumber: 7,
    closeReason: "approach",
    next: "cancel",
  } as const;

  function isDone(action: RepeatableAction, state: Closed = {}) {
    const done = createIsMcpActionDone({
      workItems: {
        findById: () => ({
          status: state.status ?? "canceled",
          source: "ui",
        }),
        lastStatusChange: () => undefined,
      },
      runs: {
        listByWorkItem: () => [
          {
            ...OPENING_RUN,
            prNumber: state.prNumber ?? 7,
            closeReason:
              state.closeReason === undefined ? "approach" : state.closeReason,
            closeEntry:
              state.closeEntry === undefined ? "mcp" : state.closeEntry,
          },
        ],
        closedPullRequestRunIds: () => new Set(state.closedRunIds ?? ["run-1"]),
      },
      inputRequests: { listByWorkItem: () => [] },
      closures: { findByWorkItem: () => undefined },
      leftovers: { decisionOf: () => undefined },
    });
    return done(action, "item-1");
  }

  test("takes a close and cancel as done", () => {
    expect(isDone(CANCEL)).toBe(true);
  });

  test.each<WorkItemStatus>(["todo", "running", "in_review", "done"])(
    "takes a close and retry as done when the item is %s",
    (status) => {
      expect(isDone({ ...CANCEL, next: "retry" }, { status })).toBe(true);
    },
  );

  test.each<[string, Closed]>([
    ["the item is not canceled", { status: "todo" }],
    ["the pull request is another one", { prNumber: 8 }],
    ["another reason was recorded", { closeReason: "defect" }],
    ["no reason was recorded", { closeReason: null }],
    ["the user closed it on the screen", { closeEntry: "screen" }],
    ["nothing records who closed it", { closeEntry: null }],
    ["the run was not closed", { closedRunIds: [] }],
  ])("does not take a close and cancel as done when %s", (_case, state) => {
    expect(isDone(CANCEL, state)).toBe(false);
  });

  test("does not take a close and retry as done while the item stays canceled", () => {
    expect(isDone({ ...CANCEL, next: "retry" })).toBe(false);
  });
});

describe("createIsMcpActionDone for a left open Issue decided over MCP", () => {
  function isDone(
    action: "close" | "keep",
    decision: LeftoverDecision | undefined,
  ) {
    const done = createIsMcpActionDone({
      workItems: {
        findById: () => ({ status: "done", source: "github_issue" }),
        lastStatusChange: () => undefined,
      },
      runs: {
        listByWorkItem: () => [],
        closedPullRequestRunIds: () => new Set(),
      },
      inputRequests: { listByWorkItem: () => [] },
      closures: { findByWorkItem: () => undefined },
      leftovers: { decisionOf: () => decision },
    });
    return done({ kind: "decide_leftover_issue", action }, "item-1");
  }

  test.each(["close", "keep"] as const)(
    "takes the same choice as done (%s)",
    (action) => {
      expect(isDone(action, { action, entry: "mcp" })).toBe(true);
    },
  );

  test.each<[string, LeftoverDecision | undefined]>([
    ["the other choice was made", { action: "keep", entry: "mcp" }],
    ["the user made the choice", { action: "close", entry: "screen" }],
    ["nothing records who made it", { action: "close", entry: null }],
    ["nothing was chosen", undefined],
  ])("does not take the choice to close as done when %s", (_case, decision) => {
    expect(isDone("close", decision)).toBe(false);
  });
});

describe("createIsMcpActionDone for the approval of workflow changes", () => {
  const action = { kind: "approve_workflow_changes" } as const;
  const approved = {
    heldSha: "a1",
    pushAllowedSha: "a1",
    pushAllowedEntry: "mcp",
  } as const;

  function doneWith(run: {
    readonly heldSha: string | null;
    readonly pushAllowedSha: string | null;
    readonly pushAllowedEntry: DecisionEntry | null;
  }): boolean {
    const isDone = createIsMcpActionDone({
      inputRequests: { listByWorkItem: () => [] },
      closures: { findByWorkItem: () => undefined },
      workItems: {
        findById: () => ({ status: "running", source: "ui" }),
        lastStatusChange: () => undefined,
      },
      leftovers: { decisionOf: () => undefined },
      runs: {
        listByWorkItem: () => [{ ...OPENING_RUN, ...run }],
        closedPullRequestRunIds: () => new Set(),
      },
    });
    return isDone(action, "item-1");
  }

  test("is done when this entry allowed the held commit", () => {
    expect(doneWith(approved)).toBe(true);
  });

  test.each([
    ["the screen allowed it", { ...approved, pushAllowedEntry: "screen" }],
    ["another commit was allowed", { ...approved, pushAllowedSha: "b2" }],
    ["nothing was allowed", { ...approved, pushAllowedSha: null }],
  ] as const)("is not done when %s", (_case, run) => {
    expect(doneWith(run)).toBe(false);
  });
});
