import { describe, expect, test } from "bun:test";

import {
  FINDING_FIX_WAITS,
  type FindingFixWait,
  type ReviewResultStage,
} from "@/server/domain/finding-fix-status";
import {
  judgePullRequestWait,
  type PullRequestWaitCause,
  reviewResultStageOf,
  waitStopOf,
} from "@/server/domain/pull-request-wait";
import {
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

type Facts = Parameters<typeof judgePullRequestWait>[0];

/** 記録から読める材料の、1つの組み合わせ。 */
type Records = {
  /** レビューの項目の状態。レビューがなければ null。 */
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
  };
}

// `finding-fix-progress.ts` が読む材料。段階で言えない待ちと、止めているものは読まない。
function factsOfStage(records: Records): Facts {
  const { review } = everyFact(records);
  return {
    review:
      review === null ? null : { ...review, causes: () => [], unsettled: null },
    changeRequest: null,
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

// 待つかと段階の、状態ごとの決まり。状態を足したら、両方の扱いを書くことを、型が求める。
const STATUS_RULES: Readonly<
  Record<
    WorkItemStatus,
    {
      /** 確かめられる PR に挙げないか。 */
      readonly held: (records: Records) => boolean;
      /** レビューの結果を待つ段階。 */
      readonly stage: (records: Records) => ReviewResultStage | null;
    }
  >
> = {
  todo: {
    held: () => true,
    stage: ({ startsByItself, rereviewQueued }) => {
      if (!startsByItself) return null;
      return rereviewQueued ? "rereview_pending" : "review_queued";
    },
  },
  running: { held: () => true, stage: () => "reviewing" },
  paused: { held: () => true, stage: () => null },
  awaiting_input: { held: () => true, stage: () => null },
  in_review: {
    held: ({ rereviewUndecided }) => rereviewUndecided,
    stage: () => null,
  },
  reported: {
    held: ({
      rereviewUndecided,
      handoffUndecided,
      postPending,
      findingFixWait,
    }) =>
      rereviewUndecided ||
      handoffUndecided ||
      postPending ||
      findingFixWait !== null,
    stage: ({ findingFixWait }) => findingFixWait,
  },
  on_hold: { held: () => false, stage: () => null },
  failed: { held: () => false, stage: () => null },
  awaiting_children: { held: () => false, stage: () => null },
  merge_checking: { held: () => false, stage: () => null },
  done: { held: () => false, stage: () => null },
  canceled: { held: () => false, stage: () => null },
};

function heldByRules(records: Records): boolean {
  if (records.request !== null) return true;
  return records.status !== null && STATUS_RULES[records.status].held(records);
}

function stageByRules(records: Records): ReviewResultStage | null {
  return records.status === null
    ? null
    : STATUS_RULES[records.status].stage(records);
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

  test("tells the stage from the facts that the review result reads", () => {
    const changed = allRecords().filter(
      (records) =>
        reviewResultStageOf(judgePullRequestWait(factsOfStage(records))) !==
        stageByRules(records),
    );

    expect(changed).toEqual([]);
  });

  test("leaves every stage to the factory", () => {
    const byPerson = allRecords().filter((records) => {
      const wait = judgePullRequestWait(everyFact(records));
      return reviewResultStageOf(wait) !== null && wait?.actor === "person";
    });

    expect(byPerson).toEqual([]);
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
