import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  attemptCautionLine,
  attemptFailureOf,
  attemptFigures,
  attemptModelLine,
  attemptPostNote,
  attemptPullRequestOf,
  attemptRereviewLimitNote,
  attemptThreadResolveLines,
  attemptVersionLine,
  continuationNoteOf,
  isAttemptExpandable,
  isAttemptOpen,
  isNewestRun,
  newestAttemptId,
  QUEUED_ATTEMPT_ID,
  redoNoteOf,
  stopMessageLinkOf,
} from "@/client/features/work-items/lib/run-attempts";

const MINUTE_MS = 60_000;

describe("newestAttemptId", () => {
  const RUNS = [{ id: "run-2" }, { id: "run-1" }];

  test("is the latest run when no request waits", () => {
    expect(newestAttemptId(RUNS, false)).toBe("run-2");
  });

  test("is the waiting request when one waits", () => {
    expect(newestAttemptId(RUNS, true)).toBe(QUEUED_ATTEMPT_ID);
  });

  test("is empty when there is no attempt", () => {
    expect(newestAttemptId([], false)).toBe("");
  });
});

describe("isNewestRun", () => {
  test.each<[string, number, boolean, boolean]>([
    ["the first run with no request waiting", 0, false, true],
    ["an older run with no request waiting", 1, false, false],
    ["the first run while a request waits", 0, true, false],
    ["an older run while a request waits", 1, true, false],
  ])("is decided for %s", (_case, index, queuedWaiting, expected) => {
    expect(isNewestRun(index, queuedWaiting)).toBe(expected);
  });
});

describe("isAttemptOpen", () => {
  test.each<[string, string, boolean]>([
    ["the newest attempt", "run-2", true],
    ["an older attempt", "run-1", false],
  ])("opens only the newest attempt by default (%s)", (_case, id, expected) => {
    expect(isAttemptOpen(id, "run-2", new Map())).toBe(expected);
  });

  test.each<[string, string, boolean]>([
    ["closed newest attempt", "run-2", false],
    ["opened older attempt", "run-1", true],
  ])("follows what the person chose (%s)", (_case, id, chosen) => {
    expect(isAttemptOpen(id, "run-2", new Map([[id, chosen]]))).toBe(chosen);
  });
});

describe("isAttemptExpandable", () => {
  const REQUEST = {
    entries: [
      {
        id: "entry-1",
        kind: "screen" as const,
        github: null,
        finding: null,
        body: "Rename the helper",
        reply: null,
      },
    ],
    requestedAt: "2026-12-04T01:00:00.000Z",
    notice: null,
  };

  test.each<[RunResult, boolean]>([
    ["running", true],
    ["failed", true],
    ["succeeded", false],
  ])("has a body to open unless it succeeded (%s)", (result, expected) => {
    expect(
      isAttemptExpandable(
        {
          result,
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
        },
        "feature",
      ),
    ).toBe(expected);
  });

  test.each<[RunResult]>([["running"], ["failed"], ["succeeded"]])(
    "has a body to open for an investigation, whatever its result (%s)",
    (result) => {
      expect(
        isAttemptExpandable(
          {
            result,
            changeRequest: null,
            prePrReviews: [],
            requirements: null,
            design: null,
          },
          "investigation",
        ),
      ).toBe(true);
    },
  );

  test("has a body to open for a review that succeeded", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
        },
        "review",
      ),
    ).toBe(true);
  });

  test.each([
    [
      "a video",
      { headSha: "a".repeat(40), outcome: "recorded", reason: null } as const,
      true,
    ],
    [
      "a reason for no video",
      {
        headSha: "a".repeat(40),
        outcome: "not_recorded",
        reason: "no_script",
      } as const,
      true,
    ],
    ["no record", null, false],
  ])(
    "has a body to open for an attempt that succeeded only when it has a recording record (%s)",
    (_case, recording, expected) => {
      expect(
        isAttemptExpandable(
          {
            result: "succeeded",
            changeRequest: null,
            prePrReviews: [],
            requirements: null,
            design: null,
            recording,
          },
          "feature",
        ),
      ).toBe(expected);
    },
  );

  test.each<[string, Run["screenshots"], boolean]>([
    [
      "images",
      {
        headSha: "a".repeat(40),
        mockupApproved: true,
        mockupOfParent: false,
        outcome: "captured",
        reason: null,
        screens: [{ name: "設定", wide: true, narrow: true }],
      },
      true,
    ],
    [
      "a reason for no images",
      {
        headSha: "a".repeat(40),
        mockupApproved: true,
        mockupOfParent: false,
        outcome: "not_captured",
        reason: "no_script",
        screens: null,
      },
      true,
    ],
    ["no record", null, false],
  ])(
    "has a body to open for an attempt that succeeded only when it has a record of the screenshots (%s)",
    (_case, screenshots, expected) => {
      expect(
        isAttemptExpandable(
          {
            result: "succeeded",
            changeRequest: null,
            prePrReviews: [],
            requirements: null,
            design: null,
            recording: null,
            screenshots,
          },
          "feature",
        ),
      ).toBe(expected);
    },
  );

  test("has no body to open for a setup that succeeded", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
        },
        "setup",
      ),
    ).toBe(false);
  });

  test("has a body to open when a revision that succeeded shows its request", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: REQUEST,
          prePrReviews: [],
          requirements: null,
          design: null,
        },
        "feature",
      ),
    ).toBe(true);
  });

  test("has a body to open when a run that went on after input shows its note", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
          continuesInputRequest: {
            id: "stop-1",
            note: "Keep the coupons",
            entry: null,
          },
        },
        "feature",
      ),
    ).toBe(true);
  });

  test("has a body to open when a run that succeeded shows its pre-PR review", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          requirements: null,
          design: null,
          prePrReviews: [
            {
              headSha: "a".repeat(40),
              outcome: "skipped",
              reason: "empty_diff",
              report: null,
              costUsd: 0,
              activeMs: 0,
              forcedReason: null,
              createdAt: "2026-12-04T09:10:00.000Z",
              fix: null,
            },
          ],
        },
        "feature",
      ),
    ).toBe(true);
  });

  test("has no body to open when a run that succeeded has no pre-PR review", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
        },
        "feature",
      ),
    ).toBe(false);
  });

  test("has a body to open when a run that succeeded shows its design", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: {
            summary: "Add a search box",
            approach: "Filter the posts.",
            files: [],
            openQuestions: [],
            overview: null,
            answers: [],
            mockup: null,
            mockupVersion: 0,
            mockupRedoable: false,
            details: null,
            decision: null,
            digest: "d".repeat(64),
            costUsd: 0.5,
            activeMs: 4000,
            createdAt: "2026-12-04T09:10:00.000Z",
            approvedAt: null,
            approvedEntry: null,
            redoable: false,
            split: null,
            refutation: null,
          },
        },
        "feature",
      ),
    ).toBe(true);
  });

  test("has no body to open when a run went on without a note", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
          continuesInputRequest: { id: "stop-1", note: null, entry: null },
        },
        "feature",
      ),
    ).toBe(false);
  });
});

describe("continuationNoteOf", () => {
  test("gives the note the person passed on", () => {
    expect(
      continuationNoteOf({
        continuesInputRequest: {
          id: "stop-1",
          note: "Keep the coupons",
          entry: null,
        },
      }),
    ).toBe("Keep the coupons");
  });

  test.each([
    ["a run that is not a continuation", { continuesInputRequest: null }],
    ["a run without that field", {}],
    [
      "a continuation without a note",
      { continuesInputRequest: { id: "s", note: null, entry: null } },
    ],
    [
      "a continuation with a blank note",
      { continuesInputRequest: { id: "s", note: " \n", entry: null } },
    ],
  ])("gives nothing for %s", (_case, run) => {
    expect(continuationNoteOf(run)).toBeUndefined();
  });
});

describe("redoNoteOf", () => {
  test("gives the note the person added to redo the requirements", () => {
    expect(
      redoNoteOf({
        requirementsRedo: { note: "Include the empty state", entry: "screen" },
      }),
    ).toBe("Include the empty state");
  });

  test("gives the note the person added to redo the design", () => {
    expect(
      redoNoteOf({
        designRedo: { note: "Keep the API as it is", entry: "screen" },
      }),
    ).toBe("Keep the API as it is");
  });

  test.each([
    ["a run that does not redo a design", { designRedo: null }],
    ["a run without that field", {}],
    [
      "a redo with a blank note",
      { designRedo: { note: " \n", entry: "screen" as const } },
    ],
  ])("gives nothing for %s", (_case, run) => {
    expect(redoNoteOf(run)).toBeUndefined();
  });
});

describe("isAttemptExpandable for a redo of a design", () => {
  test("has a body to open for a run that succeeded after a redo with a note", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
          designRedo: { note: "Keep the API as it is", entry: "screen" },
        },
        "feature",
      ),
    ).toBe(true);
  });
});

describe("stopMessageLinkOf", () => {
  const STOP = {
    id: "stop-1",
    state: "continued",
    hasAgentMessage: true,
  } as const;

  test("gives the link for a stop run whose stop is not on the card", () => {
    expect(
      stopMessageLinkOf({ result: "failed", inputRequest: STOP }, null),
    ).toBe(true);
  });

  test("gives the link for a stop run when the card shows another stop", () => {
    expect(
      stopMessageLinkOf({ result: "failed", inputRequest: STOP }, "stop-2"),
    ).toBe(true);
  });

  test("gives no link when the card shows the stop of the run", () => {
    expect(
      stopMessageLinkOf({ result: "failed", inputRequest: STOP }, "stop-1"),
    ).toBe(false);
  });

  test("gives no link when the stop has no last message", () => {
    expect(
      stopMessageLinkOf(
        {
          result: "failed",
          inputRequest: { ...STOP, hasAgentMessage: false },
        },
        null,
      ),
    ).toBe(false);
  });

  test("gives no link for a failed run that did not stop", () => {
    expect(
      stopMessageLinkOf({ result: "failed", inputRequest: null }, null),
    ).toBe(false);
  });

  test("gives no link for a run that is not called a stop", () => {
    expect(
      stopMessageLinkOf({ result: "succeeded", inputRequest: STOP }, null),
    ).toBe(false);
  });
});

describe("attemptFigures", () => {
  const NOW = Date.parse("2026-12-04T01:12:00.000Z");

  function attempt(result: RunResult, finishedAt: string | null = null) {
    return {
      result,
      startedAt: "2026-12-04T01:00:00.000Z",
      finishedAt,
      activeMs: 8 * MINUTE_MS,
      pausedMs: 0,
      costUsd: 1.234,
    };
  }

  test("counts a running attempt up to now", () => {
    expect(attemptFigures(attempt("running"), NOW)).toEqual(["12分", "$1.23"]);
  });

  test("gives the active time of a paused attempt", () => {
    expect(attemptFigures(attempt("paused"), NOW)).toEqual(["8分", "$1.23"]);
  });

  test.each<RunResult>(["succeeded", "failed", "canceled"])(
    "gives the time from the start to the end of a finished attempt (%s)",
    (result) => {
      const finishedAt = "2026-12-04T01:06:00.000Z";

      expect(attemptFigures(attempt(result, finishedAt), NOW)).toEqual([
        "6分",
        "$1.23",
      ]);
    },
  );
  test("tells the paused time of a finished attempt", () => {
    const finished = {
      ...attempt("succeeded", "2026-12-04T01:06:00.000Z"),
      pausedMs: 233_062,
    };

    expect(attemptFigures(finished, NOW)).toEqual([
      "6分（うち一時停止3分）",
      "$1.23",
    ]);
  });
  describe("attemptPullRequestOf", () => {});

  const PR_URL = "https://github.com/example/repo/pull/34";
  const OLD_URL = "https://github.com/example/repo/pull/33";

  test("links the pull request of an earlier attempt", () => {
    expect(
      attemptPullRequestOf({ prNumber: 33, prUrl: OLD_URL }, PR_URL),
    ).toEqual({ number: 33, url: OLD_URL });
  });

  test("links the pull request when the side panel shows none", () => {
    expect(attemptPullRequestOf({ prNumber: 34, prUrl: PR_URL }, null)).toEqual(
      { number: 34, url: PR_URL },
    );
  });

  test.each<[string, { prNumber: number | null; prUrl: string | null }]>([
    ["the pull request in the side panel", { prNumber: 34, prUrl: PR_URL }],
    ["no pull request", { prNumber: null, prUrl: null }],
  ])("links nothing (%s)", (_case, run) => {
    expect(attemptPullRequestOf(run, PR_URL)).toBeUndefined();
  });
});

describe("attemptFailureOf", () => {
  const FAILED = {
    result: "failed" as const,
    phase: "verifying" as const,
    failureKind: "checks_failed" as const,
    failedCheck: "test",
    failureDetail: "check test failed:\nexpected 1\n",
  };

  test("leaves the reason out of the attempt shown in the notice", () => {
    expect(attemptFailureOf(FAILED, true, "failed")).toEqual({
      reason: undefined,
      check: "test",
      output: { output: "expected 1\n" },
    });
  });

  test("leaves the reason out of the newest attempt of an item that waits for input", () => {
    expect(attemptFailureOf(FAILED, true, "awaiting_input")?.reason).toBe(
      undefined,
    );
  });

  test.each<[string, boolean, WorkItemStatus]>([
    ["an earlier attempt of a failed item", false, "failed"],
    [
      "an earlier attempt of an item that waits for input",
      false,
      "awaiting_input",
    ],
    ["the newest attempt of an item waiting again", true, "todo"],
  ])("keeps the reason nothing else shows (%s)", (_case, newest, status) => {
    expect(attemptFailureOf(FAILED, newest, status)?.reason).toBe(
      "検証が通りませんでした",
    );
  });

  describe("the sentence of the factory in the detail", () => {
    const SENTENCE =
      "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)";
    const WITH_SENTENCE = {
      ...FAILED,
      failureDetail: `${SENTENCE}\n\ncheck test failed:\nexpected 1\n`,
    };

    test("is left out of the newest attempt when the band says the same", () => {
      expect(
        attemptFailureOf(WITH_SENTENCE, true, "awaiting_input", true)?.output,
      ).toEqual({ output: "expected 1\n" });
    });

    test("stays in an earlier attempt, which the band does not say", () => {
      expect(
        attemptFailureOf(WITH_SENTENCE, false, "awaiting_input", true)?.output,
      ).toEqual({ output: WITH_SENTENCE.failureDetail });
    });

    test("stays in the newest attempt of an item that failed, which the band does not say", () => {
      expect(
        attemptFailureOf(WITH_SENTENCE, true, "failed", false)?.output,
      ).toEqual({ output: WITH_SENTENCE.failureDetail });
    });

    test("stays when the band says something else", () => {
      expect(
        attemptFailureOf(WITH_SENTENCE, true, "awaiting_input", false)?.output,
      ).toEqual({ output: WITH_SENTENCE.failureDetail });
    });
  });

  test("has no reason without a failure kind", () => {
    expect(
      attemptFailureOf(
        {
          ...FAILED,
          failureKind: null,
          failedCheck: null,
          failureDetail: "boom",
        },
        false,
        "failed",
      ),
    ).toEqual({ reason: undefined, check: null, output: { output: "boom" } });
  });

  test("gives nothing when nothing is left to show", () => {
    expect(
      attemptFailureOf(
        {
          result: "failed",
          phase: "verifying",
          failureKind: "time_exceeded",
          failedCheck: null,
          failureDetail: null,
        },
        true,
        "failed",
      ),
    ).toBeUndefined();
  });

  describe("an attempt that made no commits", () => {
    const NO_COMMITS = {
      result: "failed" as const,
      phase: "implementing" as const,
      failureKind: "no_commits" as const,
      failedCheck: null,
      failureDetail: "the agent made no commits",
    };

    test.each<[string, WorkItemStatus]>([
      ["failed", "failed"],
      ["waiting for input", "awaiting_input"],
    ])(
      "gives nothing for the newest attempt of an item that is %s",
      (_case, status) => {
        expect(attemptFailureOf(NO_COMMITS, true, status)).toBeUndefined();
      },
    );

    test("gives the reason alone for an earlier attempt, without the sentence of the server", () => {
      expect(attemptFailureOf(NO_COMMITS, false, "failed")).toEqual({
        reason: "エージェントが何もコミットしませんでした",
        check: null,
        output: null,
      });
    });
  });

  test.each([
    ["budget_exceeded", "金額の上限が足りず、設計を書けませんでした"],
    ["time_exceeded", "時間の上限が足りず、設計を書けませんでした"],
  ] as const)(
    "says that the design ran out of the limit (%s)",
    (failureKind, text) => {
      expect(
        attemptFailureOf(
          {
            result: "failed",
            phase: "designing",
            failureKind,
            failedCheck: null,
            failureDetail: "boom",
          },
          false,
          "failed",
        )?.reason,
      ).toBe(text);
    },
  );

  test("keeps the sentence of the failure kind for another failure of the design", () => {
    expect(
      attemptFailureOf(
        {
          result: "failed",
          phase: "designing",
          failureKind: "no_design",
          failedCheck: null,
          failureDetail: "boom",
        },
        false,
        "failed",
      )?.reason,
    ).toBe("設計をエージェントが書きませんでした");
  });

  test("gives nothing for an attempt that did not fail", () => {
    expect(
      attemptFailureOf({ ...FAILED, result: "canceled" }, false, "canceled"),
    ).toBeUndefined();
  });
});

describe("attemptPostNote", () => {
  type Post = NonNullable<NonNullable<Run["reviewPost"]>["post"]>;

  function reviewed(post: Partial<Post> | null, enabled = true) {
    return {
      reviewPost: {
        enabled,
        trigger: "label" as const,
        followsHeadSha: null,
        rereviewsLeft: 3,
        rereviewLimit: 3,
        lineComments: null,
        requested: false,
        requestedEntry: null,
        requestable: false,
        reviewOn: true,
        threadResolves: [],
        readsCheck: null,
        readCount: 0,
        unreadFiles: null,
        post:
          post === null
            ? null
            : {
                state: "posted" as const,
                reason: null,
                attempts: 1,
                final: false,
                unwatched: false,
                url: null,
                draft: false,
                status: null,
                updatedAt: "2026-12-11T09:00:00.000Z",
                ...post,
              },
      },
    };
  }

  test("tells why a review was skipped, in the words of the result tab", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "skipped", reason: "before_enabled" }),
        "discarded",
      ),
    ).toBe(
      "投稿: GitHub に投稿しませんでした。このレビューが終わった後に「レビューの投稿」を有効にしたためです。",
    );
  });

  test("tells why a review was held", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "held", reason: "leak_found" }),
        "discarded",
      ),
    ).toBe(
      "投稿: GitHub への投稿を止めました。レビューに秘密の値に見えるものがあります。",
    );
  });

  test("tells that a review could not be written", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "failed", reason: "rate_limited", attempts: 1 }),
        "discarded",
      ),
    ).toBe(
      "投稿: GitHub の回数の上限に達したため投稿できませんでした。時間をおいて再試行します。",
    );
  });

  test("tells that a post that waited to be retried is no longer tried after the re-review after a fix", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "failed", reason: "rate_limited", attempts: 1 }),
        "continued",
      ),
    ).toBe(
      "投稿: GitHub の回数の上限に達したため投稿できませんでした。時間をおいて再試行します。この回の投稿は修正の後の再レビューに進んだので再試行しません。",
    );
  });

  test("tells the same for a post that waits for the pending review of the person", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "waiting_pending_review" }),
        "continued",
      ),
    ).toEndWith("再試行しません。");
  });

  test("tells the same for a post whose outcome is not known yet", () => {
    expect(
      attemptPostNote(reviewed({ state: "unknown" }), "continued"),
    ).toEndWith("再試行しません。");
  });

  test("does not add it to a post that was held and is not retried anyway", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "held", reason: "leak_found" }),
        "continued",
      ),
    ).toBe(
      "投稿: GitHub への投稿を止めました。レビューに秘密の値に見えるものがあります。",
    );
  });

  test("does not add it to a post that was tried the last time", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "failed", final: true, attempts: 3 }),
        "continued",
      ),
    ).not.toEndWith("再試行しません。");
  });

  test("does not add it to a post whose check ended", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "unknown", reason: "unknown_expired" }),
        "continued",
      ),
    ).not.toEndWith("再試行しません。");
  });

  test("tells that a draft was discarded on GitHub", () => {
    expect(
      attemptPostNote(reviewed({ state: "discarded" }), "discarded"),
    ).toStartWith("投稿: 下書きは GitHub で破棄されました。");
  });

  test("tells that the outcome of a write is unknown", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "unknown", reason: "unknown_outcome" }),
        "discarded",
      ),
    ).toStartWith("投稿: GitHub に投稿できたか分かりません。");
  });

  test("tells that the post waits for a pending review", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "waiting_pending_review" }),
        "discarded",
      ),
    ).toStartWith("投稿: GitHub への投稿を待っています。");
  });

  test("leaves out the lines that follow the first sentence", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "failed", reason: null, status: "failed" }),
        "discarded",
      ),
    ).not.toContain("コミットステータス");
  });

  test.each<Post["state"]>(["posting", "posted", "posted_draft"])(
    "says nothing of a review that was written (%s)",
    (state) => {
      expect(attemptPostNote(reviewed({ state }), "discarded")).toBeUndefined();
    },
  );

  test.each<[string, boolean]>([
    ["the posting is off", false],
    ["the posting is on and not applied yet", true],
  ])("says nothing without a post record when %s", (_case, enabled) => {
    expect(
      attemptPostNote(reviewed(null, enabled), "discarded"),
    ).toBeUndefined();
  });

  test("says nothing of the run whose result the result tab shows", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "skipped", reason: "before_enabled" }),
        "open",
      ),
    ).toBeUndefined();
  });

  test("says nothing of a run that has no report", () => {
    expect(
      attemptPostNote(
        reviewed({ state: "skipped", reason: "before_enabled" }),
        undefined,
      ),
    ).toBeUndefined();
  });

  test("says nothing of a run that is not a review", () => {
    expect(attemptPostNote({ reviewPost: null }, "discarded")).toBeUndefined();
  });
});

describe("attemptThreadResolveLines", () => {
  function resolved(
    threadResolves: NonNullable<Run["reviewPost"]>["threadResolves"],
  ): Pick<Run, "reviewPost"> {
    return {
      reviewPost: {
        enabled: true,
        trigger: "reply",
        followsHeadSha: null,
        rereviewsLeft: 2,
        rereviewLimit: 3,
        lineComments: 2,
        requested: false,
        requestedEntry: null,
        requestable: false,
        reviewOn: true,
        threadResolves,
        readsCheck: null,
        readCount: 0,
        unreadFiles: null,
        post: null,
      },
    };
  }

  test("tells how many threads of the previous review were resolved", () => {
    expect(
      attemptThreadResolveLines(
        resolved([{ state: "resolved", reason: null, retry: true, count: 2 }]),
      ),
    ).toEqual(["前の指摘のスレッドを2件解決しました。"]);
  });

  test("tells the threads that could not be resolved after the ones that were", () => {
    expect(
      attemptThreadResolveLines(
        resolved([
          { state: "resolved", reason: null, retry: true, count: 1 },
          { state: "failed", reason: "rejected", retry: true, count: 1 },
        ]),
      ),
    ).toEqual([
      "前の指摘のスレッドを1件解決しました。",
      "前の指摘のスレッド1件は GitHub が解決を受け付けませんでした。時間をおいて再試行します。",
    ]);
  });

  test("gives nothing for a run that did not try to resolve a thread", () => {
    expect(attemptThreadResolveLines(resolved([]))).toEqual([]);
  });

  test("gives nothing for a run that is not a review", () => {
    expect(attemptThreadResolveLines({ reviewPost: null })).toEqual([]);
  });
});

describe("attemptRereviewLimitNote", () => {
  function atLimit(rereviewsLeft: number): Pick<Run, "reviewPost"> {
    return {
      reviewPost: {
        enabled: true,
        trigger: "reply",
        followsHeadSha: null,
        rereviewsLeft,
        rereviewLimit: 3,
        lineComments: 2,
        requested: false,
        requestedEntry: null,
        requestable: false,
        reviewOn: true,
        threadResolves: [],
        readsCheck: null,
        readCount: 0,
        unreadFiles: null,
        post: null,
      },
    };
  }

  test("tells that the limit of the automatic re-reviews was reached", () => {
    expect(attemptRereviewLimitNote(atLimit(0), true)).toBe(
      "自動の再レビューは上限の3回に達しました。ラベルを付け直すとまた自動で始まります。",
    );
  });

  test("gives nothing while re-reviews are left", () => {
    expect(attemptRereviewLimitNote(atLimit(2), true)).toBeUndefined();
  });

  test("gives nothing for an attempt that is not the newest", () => {
    expect(attemptRereviewLimitNote(atLimit(0), false)).toBeUndefined();
  });

  test("gives nothing for a run that is not a review", () => {
    expect(
      attemptRereviewLimitNote({ reviewPost: null }, true),
    ).toBeUndefined();
  });
});

describe("isAttemptExpandable for requirements", () => {
  test("has a body to open for a run that succeeded with requirements", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: {
            summary: "S",
            acceptanceCriteria: ["C"],
            constraints: [],
            outOfScope: [],
            openQuestions: [],
            digest: "d".repeat(64),
            costUsd: 0.1,
            activeMs: 1000,
            createdAt: "2026-12-04T09:10:00.000Z",
            approvedAt: null,
            approvedEntry: null,
            redoable: false,
          },
          design: null,
        },
        "feature",
      ),
    ).toBe(true);
  });

  test("has a body to open for a run that succeeded after a redo of the requirements with a note", () => {
    expect(
      isAttemptExpandable(
        {
          result: "succeeded",
          changeRequest: null,
          prePrReviews: [],
          requirements: null,
          design: null,
          requirementsRedo: {
            note: "Include the empty state",
            entry: "screen",
          },
        },
        "feature",
      ),
    ).toBe(true);
  });
});

describe("attemptVersionLine", () => {
  // 新しい順。`versions` は、その回の起動が使った版。
  function runsOf(...versions: (readonly string[])[]) {
    return versions.map((claudeCodeVersions, index) => ({
      id: `run-${versions.length - index}`,
      claudeCodeVersions,
    }));
  }

  test("is nothing when the attempt launched no claude that told its version", () => {
    expect(attemptVersionLine(runsOf([]), "run-1")).toBeUndefined();
  });

  test("is nothing for the only version of an attempt that has no earlier attempt", () => {
    expect(attemptVersionLine(runsOf(["2.1.348"]), "run-1")).toBeUndefined();
  });

  test("writes several versions in the order they were first used", () => {
    expect(attemptVersionLine(runsOf(["2.1.348", "2.1.349"]), "run-1")).toBe(
      "Claude Code 2.1.348、2.1.349",
    );
  });

  test("is nothing when the only version is the same as the attempt before", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.348"], ["2.1.348"]), "run-2"),
    ).toBeUndefined();
  });

  test("says what the version changed from when it differs from the attempt before", () => {
    expect(attemptVersionLine(runsOf(["2.1.349"], ["2.1.348"]), "run-2")).toBe(
      "Claude Code 2.1.349（2.1.348 から変更）",
    );
  });

  test("does not say what the version changed from when the attempt before used several versions", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.349"], ["2.1.347", "2.1.348"]), "run-2"),
    ).toBe("Claude Code 2.1.349");
  });

  test("is nothing after an attempt that used several versions when it is one of them", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.348"], ["2.1.347", "2.1.348"]), "run-2"),
    ).toBeUndefined();
  });

  test("is nothing when the only version is the same as the nearest attempt before that has a version", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.348"], [], ["2.1.348"]), "run-3"),
    ).toBeUndefined();
  });

  test("writes each change when the version goes from A to B and back to A", () => {
    const runs = runsOf(["2.1.348"], ["2.1.349"], ["2.1.348"]);

    expect(
      ["run-1", "run-2", "run-3"].map((id) => attemptVersionLine(runs, id)),
    ).toEqual([
      undefined,
      "Claude Code 2.1.349（2.1.348 から変更）",
      "Claude Code 2.1.348（2.1.349 から変更）",
    ]);
  });

  test("compares the first version of the attempt, not the last", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.348", "2.1.349"], ["2.1.348"]), "run-2"),
    ).toBe("Claude Code 2.1.348、2.1.349");
  });

  test("skips an attempt before it that has no version", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.349"], [], ["2.1.348"]), "run-3"),
    ).toBe("Claude Code 2.1.349（2.1.348 から変更）");
  });

  test("compares with nothing when no attempt before it has a version", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.349"], [], []), "run-3"),
    ).toBeUndefined();
  });

  test("does not look at the attempts after it", () => {
    expect(
      attemptVersionLine(runsOf(["2.1.349"], ["2.1.348"]), "run-1"),
    ).toBeUndefined();
  });

  test("is nothing for an attempt that is not in the list", () => {
    expect(attemptVersionLine(runsOf(["2.1.348"]), "run-9")).toBeUndefined();
  });
});

describe("attemptModelLine", () => {
  type ModelRun = Parameters<typeof attemptModelLine>[0];

  function run(overrides: Partial<ModelRun> = {}): ModelRun {
    return {
      models: ["claude-opus-5-6"],
      modelMismatch: false,
      efforts: [{ requested: "high", actual: "high", pending: false }],
      ...overrides,
    };
  }

  test.each<[string, ModelRun["efforts"][number]]>([
    [
      "the effort is the asked one",
      { requested: "high", actual: "high", pending: false },
    ],
    [
      "no effort was asked for",
      { requested: null, actual: "medium", pending: false },
    ],
    [
      "the effort in use is not known",
      { requested: "high", actual: null, pending: true },
    ],
  ])("is nothing when %s", (_case, effort) => {
    expect(attemptModelLine(run({ efforts: [effort] }))).toBeUndefined();
  });

  test("tells that a model that was not asked for ran", () => {
    expect(
      attemptModelLine(
        run({ models: ["claude-sonnet-5-6"], modelMismatch: true }),
      ),
    ).toBe("モデル claude-sonnet-5-6（指定と違うモデル） · effort high");
  });

  test("tells that an effort that was not asked for was in use", () => {
    expect(
      attemptModelLine(
        run({
          efforts: [{ requested: "high", actual: "medium", pending: false }],
        }),
      ),
    ).toBe("モデル claude-opus-5-6 · effort medium（指定は high）");
  });
});

describe("attemptCautionLine", () => {
  type CautionRun = Parameters<typeof attemptCautionLine>[0][number];

  const MIGRATION = { flags: [{ label: "マイグレーション" }] };
  const NOTHING = { flags: [] };

  // 新しい順。値は、その回が残した変更の要約と、PR の番号。
  function runsOf(
    ...given: (readonly [CautionRun["changeSummary"], number | null])[]
  ): readonly CautionRun[] {
    return given.map(([changeSummary, prNumber], index) => ({
      id: `run-${given.length - index}`,
      prNumber,
      changeSummary,
    }));
  }

  test("names the changes of the attempt that made the pull request", () => {
    expect(attemptCautionLine(runsOf([MIGRATION, 34]), "run-1")).toBe(
      "注意が必要な変更: マイグレーション",
    );
  });

  test("is nothing when no change needs caution", () => {
    expect(attemptCautionLine(runsOf([NOTHING, 34]), "run-1")).toBeUndefined();
  });

  test("is nothing when the attempt recorded no summary", () => {
    expect(attemptCautionLine(runsOf([null, 34]), "run-1")).toBeUndefined();
  });

  test("is nothing for an attempt without a pull request, as a review is", () => {
    expect(
      attemptCautionLine(runsOf([MIGRATION, null]), "run-1"),
    ).toBeUndefined();
  });

  test("is nothing when a later attempt has the same changes", () => {
    expect(
      attemptCautionLine(runsOf([MIGRATION, 34], [MIGRATION, 34]), "run-2"),
    ).toBeUndefined();
  });

  test("says that a later attempt took the changes away", () => {
    expect(
      attemptCautionLine(runsOf([NOTHING, 34], [MIGRATION, 34]), "run-2"),
    ).toBe("注意が必要な変更: なし");
  });

  test("compares over an attempt that recorded no summary", () => {
    expect(
      attemptCautionLine(
        runsOf([MIGRATION, 34], [null, 34], [MIGRATION, 34]),
        "run-3",
      ),
    ).toBeUndefined();
  });

  test("does not compare with another pull request", () => {
    expect(
      attemptCautionLine(runsOf([MIGRATION, 35], [MIGRATION, 34]), "run-2"),
    ).toBe("注意が必要な変更: マイグレーション");
  });
});
