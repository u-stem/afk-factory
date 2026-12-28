import { describe, expect, test } from "bun:test";

import {
  FINDING_FIX_WAITS,
  type FindingFixWait,
} from "@/server/domain/finding-fix-status";
import {
  factoryWaitOf,
  judgePullRequestWait,
  type PullRequestWait,
  type PullRequestWaitCause,
  waitStopOf,
} from "@/server/domain/pull-request-wait";
import {
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

type Facts = Parameters<typeof judgePullRequestWait>[0];

/** 記録から読める材料の、1つの組み合わせ。 */
type Records = {
  /** レビューのタスクの状態。レビューがなければ null。 */
  readonly status: WorkItemStatus | null;
  /** レビューを止めているもの。なければ null。 */
  readonly cause: PullRequestWaitCause | null;
  readonly startsByItself: boolean;
  readonly rereviewQueued: boolean;
  readonly findingFixWait: FindingFixWait | null;
  readonly rereviewUndecided: boolean;
  readonly handoffUndecided: boolean;
  readonly postPending: boolean;
  /** 並んでいる修正依頼を止めているもの。枠を待つだけなら `slot`、並んでいなければ null。 */
  readonly request: PullRequestWaitCause | "slot" | null;
  /** 片づいていない CI の失敗について、次に動く側。失敗がなければ null。 */
  readonly ciFailure: "person" | "factory" | null;
};

const QUIET: Records = {
  status: null,
  cause: null,
  startsByItself: true,
  rereviewQueued: false,
  findingFixWait: null,
  rereviewUndecided: false,
  handoffUndecided: false,
  postPending: false,
  request: null,
  ciFailure: null,
};

// すべての材料を読んだとき。
function everyFact(records: Records): Facts {
  return {
    review:
      records.status === null
        ? null
        : {
            status: records.status,
            causes: () => (records.cause === null ? [] : [records.cause]),
            queue: {
              startsByItself: () => records.startsByItself,
              rereview: () => records.rereviewQueued,
            },
            findingFixWait: () => records.findingFixWait,
            unsettled: {
              rereview: () => records.rereviewUndecided,
              handoff: () => records.handoffUndecided,
              post: () => records.postPending,
            },
          },
    changeRequest:
      records.request === null
        ? null
        : {
            stop:
              records.request === "slot" ? null : waitStopOf([records.request]),
          },
    ciFailure: records.ciFailure,
  };
}

function judge(records: Partial<Records>) {
  return judgePullRequestWait(everyFact({ ...QUIET, ...records }));
}

function allRecords(): readonly Records[] {
  const both = [false, true];
  // 止めているものは、解く側ごとに1つで足りる。
  const causes = [null, "auto_run_off", "usage_limited"] as const;
  const requests = [null, "slot", "auto_run_off", "usage_limited"] as const;
  return [null, ...WORK_ITEM_STATUSES].flatMap((status) =>
    [null, ...FINDING_FIX_WAITS].flatMap((findingFixWait) =>
      requests.flatMap((request) =>
        causes.flatMap((cause) =>
          both.flatMap((startsByItself) =>
            both.flatMap((rereviewQueued) =>
              both.flatMap((rereviewUndecided) =>
                both.flatMap((handoffUndecided) =>
                  both.map((postPending) => ({
                    status,
                    findingFixWait,
                    request,
                    cause,
                    startsByItself,
                    rereviewQueued,
                    rereviewUndecided,
                    handoffUndecided,
                    postPending,
                    ciFailure: null,
                  })),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

// 確かめられる PR に挙げないかの、状態ごとの決まり。状態を足したら、扱いを書くことを、型が求める。
const HELD_RULES: Readonly<
  Record<WorkItemStatus, (records: Records) => boolean>
> = {
  todo: () => true,
  running: () => true,
  paused: () => true,
  awaiting_input: () => true,
  in_review: ({ rereviewUndecided }) => rereviewUndecided,
  reported: ({
    rereviewUndecided,
    handoffUndecided,
    postPending,
    findingFixWait,
  }) =>
    rereviewUndecided ||
    handoffUndecided ||
    postPending ||
    findingFixWait !== null,
  on_hold: () => false,
  failed: () => false,
  awaiting_children: () => false,
  merge_checking: () => false,
  done: () => false,
  canceled: () => false,
};

function heldByRules(records: Records): boolean {
  if (records.request !== null) return true;
  return records.status !== null && HELD_RULES[records.status](records);
}

describe("every combination of the review and the change request", () => {
  test("waits exactly when the review or the change request is not settled", () => {
    const changed = allRecords().filter(
      (records) =>
        (judgePullRequestWait(everyFact(records)) !== null) !==
        heldByRules(records),
    );

    expect(changed).toEqual([]);
  });

  test("tells a person whenever a person stops the change request", () => {
    const hidden = allRecords().filter(
      (records) =>
        records.request === "auto_run_off" &&
        judgePullRequestWait(everyFact(records))?.actor !== "person",
    );

    expect(hidden).toEqual([]);
  });
});

describe("judgePullRequestWait", () => {
  test("waits for nothing without a review and a change request", () => {
    expect(judge({})).toBeNull();
  });

  test.each<[Partial<Records>, string]>([
    [{ status: "running" }, "reviewing"],
    [{ status: "todo" }, "review_queued"],
    [{ status: "todo", rereviewQueued: true }, "rereview_pending"],
    [{ status: "paused" }, "review_paused"],
    [{ status: "awaiting_input" }, "review_awaiting_input"],
    [{ status: "in_review", rereviewUndecided: true }, "rereview_undecided"],
    [
      { status: "reported", rereviewUndecided: true, handoffUndecided: true },
      "rereview_undecided",
    ],
    [
      { status: "reported", handoffUndecided: true, postPending: true },
      "handoff_undecided",
    ],
    [{ status: "reported", postPending: true }, "review_post_pending"],
    [{ request: "slot" }, "change_request_queued"],
  ])("leaves %o to the factory when nothing stops it", (records, reason) => {
    expect<unknown>(judge(records)).toEqual({
      reason,
      cause: null,
      actor: "factory",
    });
  });

  test.each<[Partial<Records>, string, PullRequestWaitCause, string]>([
    [{ status: "todo" }, "review_queued", "ci_running", "factory"],
    [
      { status: "todo", rereviewQueued: true },
      "rereview_pending",
      "usage_limited",
      "factory",
    ],
    [
      { status: "todo", startsByItself: false },
      "review_blocked",
      "scheduled",
      "factory",
    ],
    [{ status: "todo" }, "review_blocked", "auto_run_off", "person"],
    [{ status: "paused" }, "review_paused", "paused_by_person", "person"],
    [{ status: "paused" }, "review_paused", "usage_limited", "factory"],
    [
      { status: "awaiting_input" },
      "review_awaiting_input",
      "answer_needed",
      "person",
    ],
  ])(
    "tells what stops the review of %o (%s, %s)",
    (records, reason, cause, actor) => {
      expect<unknown>(judge({ ...records, cause })).toEqual({
        reason,
        cause,
        actor,
      });
    },
  );

  test.each<[PullRequestWaitCause, string, string]>([
    ["finding_off", "change_request_blocked", "person"],
    ["review_undecided", "change_request_queued", "factory"],
  ])("tells what stops the change request (%s)", (request, reason, actor) => {
    expect<unknown>(judge({ request })).toEqual({
      reason,
      cause: request,
      actor,
    });
  });

  test.each<[FindingFixWait, PullRequestWaitCause | null]>([
    ["handoff_pending", null],
    ["fix_queued", null],
    ["fix_update_hold", "held"],
    ["fix_update_pending", "update_pending"],
    ["fix_usage_threshold", "usage_threshold"],
    ["fix_usage_limit", "usage_limited"],
    ["fix_running", null],
    ["rereview_pending", null],
  ])(
    "tells that the factory moves a reported review that waits (%s)",
    (findingFixWait, cause) => {
      expect(judge({ status: "reported", findingFixWait })).toEqual({
        reason: findingFixWait,
        cause,
        actor: "factory",
      });
    },
  );

  test("tells the wait of the review before the change request when the same side moves both", () => {
    expect([
      judge({ status: "running", request: "usage_limited" })?.reason,
      judge({
        status: "paused",
        cause: "resume_needed",
        request: "auto_run_off",
      })?.reason,
    ]).toEqual(["reviewing", "review_paused"]);
  });

  // 指摘だけの依頼がリポジトリの印で止まると、レビューは、ファクトリーが直すのを待つと答える。
  test("tells the change request that a person moves before the review that the factory moves", () => {
    expect(
      judge({
        status: "reported",
        findingFixWait: "fix_queued",
        request: "repository_unavailable",
      }),
    ).toEqual({
      reason: "change_request_blocked",
      cause: "repository_unavailable",
      actor: "person",
    });
  });
});

describe("judgePullRequestWait for a failed CI", () => {
  const FAILED = { reason: "ci_failed", cause: null, actor: "person" };

  test("tells who moves the failure when nothing else waits", () => {
    expect<unknown>(judge({ ciFailure: "person" })).toEqual(FAILED);
    expect<unknown>(judge({ ciFailure: "factory" })).toEqual({
      reason: "ci_repairing",
      cause: null,
      actor: "factory",
    });
  });

  test("tells a person before a review that the factory moves", () => {
    expect<unknown>(judge({ status: "running", ciFailure: "person" })).toEqual(
      FAILED,
    );
    expect(judge({ status: "running", ciFailure: "factory" })?.reason).toBe(
      "reviewing",
    );
  });

  test("tells the review first when a person has to move it", () => {
    expect(
      judge({
        status: "paused",
        cause: "paused_by_person",
        ciFailure: "person",
      })?.reason,
    ).toBe("review_paused");
  });

  test("tells the change request that starts by itself, which moves the head", () => {
    expect(judge({ request: "slot", ciFailure: "person" })?.reason).toBe(
      "change_request_queued",
    );
    expect(
      judge({ status: "running", request: "slot", ciFailure: "person" })
        ?.reason,
    ).toBe("reviewing");
  });

  test("leaves the item to the factory only while the factory moves it", () => {
    const facts = { reviewNumber: null, heldByConflict: () => false };

    expect(factoryWaitOf(judge({ ciFailure: "factory" }), facts)).toEqual({
      reason: "ci_repairing",
      reviewNumber: null,
    });
    expect(factoryWaitOf(judge({ ciFailure: "person" }), facts)).toBeNull();
  });
});

describe("judgePullRequestWait for a review that waits for its start time", () => {
  const SCHEDULED = {
    status: "todo",
    cause: "scheduled",
    startsByItself: false,
  } as const;

  test.each<[PullRequestWaitCause | "slot", string, string]>([
    ["slot", "change_request_queued", "factory"],
    ["usage_limited", "change_request_queued", "factory"],
    ["auto_run_off", "change_request_blocked", "person"],
  ])(
    "tells the change request, which comes first (%s)",
    (request, reason, actor) => {
      expect<unknown>(judge({ ...SCHEDULED, request })).toMatchObject({
        reason,
        actor,
      });
    },
  );

  test("tells the review when no change request is queued", () => {
    expect(judge(SCHEDULED)?.cause).toBe("scheduled");
  });
});

describe("factoryWaitOf", () => {
  const REVIEWING: PullRequestWait = {
    reason: "reviewing",
    cause: null,
    actor: "factory",
  };
  const QUEUED: PullRequestWait = {
    reason: "change_request_queued",
    cause: null,
    actor: "factory",
  };

  function placed(
    wait: PullRequestWait | null,
    options: { readonly conflict?: boolean; readonly number?: null } = {},
  ) {
    return factoryWaitOf(wait, {
      reviewNumber: options.number === null ? null : 125,
      heldByConflict: () => options.conflict ?? false,
    });
  }

  test("leaves a pull request that waits for nothing to the person", () => {
    expect(placed(null)).toBeNull();
  });

  test("tells the review that the factory moves, with its number", () => {
    expect(placed(REVIEWING)).toEqual({
      reason: "reviewing",
      reviewNumber: 125,
    });
  });

  test("tells a queued change request without the number of the review", () => {
    expect(placed(QUEUED)).toEqual({
      reason: "change_request_queued",
      reviewNumber: null,
    });
  });

  test.each<PullRequestWait>([
    { reason: "review_paused", cause: "paused_by_person", actor: "person" },
    { reason: "change_request_blocked", cause: "finding_off", actor: "person" },
  ])("leaves a wait that a person moves to the person (%o)", (wait) => {
    expect(placed(wait)).toBeNull();
  });

  test("leaves a review that waits for its start time to the person", () => {
    expect(
      placed({
        reason: "review_blocked",
        cause: "scheduled",
        actor: "factory",
      }),
    ).toBeNull();
  });

  test("tells a blocked review that the factory moves", () => {
    expect(
      placed({
        reason: "review_blocked",
        cause: "extension_unavailable",
        actor: "factory",
      }),
    ).toEqual({ reason: "review_blocked", reviewNumber: 125 });
  });

  test.each([REVIEWING, QUEUED])(
    "leaves a conflict that a person moves to the person (%o)",
    (wait) => {
      expect(placed(wait, { conflict: true })).toBeNull();
    },
  );

  test("tells nothing for a wait of a review without its number", () => {
    expect(placed(REVIEWING, { number: null })).toBeNull();
  });

  // 動く側だけを見て決める。理由が増えても、人が動く待ちが「進行中」に移らないことを確かめる。
  test("places every combination by the side that moves it", () => {
    const wrong = allRecords().filter((records) => {
      const wait = judgePullRequestWait(everyFact(records));
      return (placed(wait) !== null) !== (wait?.actor === "factory");
    });

    expect(wrong).toEqual([]);
  });
});

describe("waitStopOf", () => {
  // 解く側の表。漏れは、`CAUSE_ACTORS` の型が断る。
  test.each<[PullRequestWaitCause, "person" | "factory"]>([
    ["repository_unavailable", "person"],
    ["finding_off", "person"],
    ["finding_review_off", "person"],
    ["finding_label_gone", "person"],
    ["auto_run_off", "person"],
    ["review_undecided", "factory"],
    ["usage_limited", "factory"],
    ["usage_threshold", "factory"],
    ["finding_label_unverified", "factory"],
    ["repository_busy", "factory"],
    ["pull_request_busy", "factory"],
    ["paused_by_person", "person"],
    ["resume_needed", "person"],
    ["answer_needed", "person"],
    ["held", "factory"],
    ["update_pending", "factory"],
    ["scheduled", "factory"],
    ["ci_running", "factory"],
    ["extension_unavailable", "factory"],
    ["setup_in_progress", "factory"],
    ["predecessor_unmerged", "factory"],
    ["no_product", "person"],
    ["no_repository", "person"],
    ["repository_not_chosen", "person"],
    ["missing_config", "person"],
    ["invalid_config", "person"],
    ["config_present", "person"],
    ["extension_denied", "person"],
    ["extension_invalid", "person"],
    ["investigation_backlog", "person"],
    ["not_found", "person"],
    ["owner_outside", "person"],
    ["no_push", "person"],
    ["archived", "person"],
  ])("tells who moves %s (%s)", (cause, actor) => {
    expect(waitStopOf([cause])).toEqual({ cause, actor });
  });

  test("tells nothing when nothing stops it", () => {
    expect(waitStopOf([])).toBeNull();
  });

  test("tells the cause that a person moves first, and else the first one", () => {
    expect([
      waitStopOf(["ci_running", "no_push", "auto_run_off"])?.cause,
      waitStopOf(["scheduled", "usage_limited"])?.cause,
    ]).toEqual(["no_push", "scheduled"]);
  });
});
