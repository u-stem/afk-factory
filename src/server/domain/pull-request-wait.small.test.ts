import { describe, expect, test } from "bun:test";

import type {
  FindingFixWait,
  ReviewResultStage,
} from "@/server/domain/finding-fix-status";
import {
  judgePullRequestWait,
  reviewResultStageOf,
} from "@/server/domain/pull-request-wait";
import {
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";

type Facts = Parameters<typeof judgePullRequestWait>[0];

const FINDING_FIX_WAITS = [
  "handoff_pending",
  "fix_queued",
  "fix_usage_threshold",
  "fix_usage_limit",
  "fix_running",
  "rereview_pending",
] as const satisfies readonly FindingFixWait[];

/** 記録から読める材料の、1つの組み合わせ。 */
type Records = {
  /** レビューの項目の状態。レビューがなければ null。 */
  readonly status: WorkItemStatus | null;
  readonly startsByItself: boolean;
  readonly rereviewQueued: boolean;
  readonly findingFixWait: FindingFixWait | null;
  readonly rereviewUndecided: boolean;
  readonly handoffUndecided: boolean;
  /** 並んでいる修正依頼が、人が何もしなくても始まるか。並んでいなければ null。 */
  readonly requestStarts: boolean | null;
};

const QUIET: Records = {
  status: null,
  startsByItself: false,
  rereviewQueued: false,
  findingFixWait: null,
  rereviewUndecided: false,
  handoffUndecided: false,
  requestStarts: null,
};

// すべての材料を読んだとき。
function everyFact(records: Records): Facts {
  return {
    review:
      records.status === null
        ? null
        : {
            status: records.status,
            queue: {
              startsByItself: () => records.startsByItself,
              rereview: () => records.rereviewQueued,
            },
            findingFixWait: () => records.findingFixWait,
            undecided: {
              rereview: () => records.rereviewUndecided,
              handoff: () => records.handoffUndecided,
            },
          },
    changeRequest:
      records.requestStarts === null
        ? null
        : { startsByItself: records.requestStarts },
  };
}

// `get-factory.ts` が読む材料。始まるかは読まない。
function factsOfCheckable(records: Records): Facts {
  const { review, changeRequest } = everyFact(records);
  return {
    review: review === null ? null : { ...review, queue: null },
    changeRequest: changeRequest === null ? null : { startsByItself: null },
  };
}

// `finding-fix-progress.ts` が読む材料。段階で言えない待ちは読まない。
function factsOfStage(records: Records): Facts {
  const { review } = everyFact(records);
  return {
    review: review === null ? null : { ...review, undecided: null },
    changeRequest: null,
  };
}

function allRecords(): readonly Records[] {
  const both = [false, true];
  return [null, ...WORK_ITEM_STATUSES].flatMap((status) =>
    [null, ...FINDING_FIX_WAITS].flatMap((findingFixWait) =>
      [null, ...both].flatMap((requestStarts) =>
        both.flatMap((startsByItself) =>
          both.flatMap((rereviewQueued) =>
            both.flatMap((rereviewUndecided) =>
              both.map((handoffUndecided) => ({
                status,
                findingFixWait,
                requestStarts,
                startsByItself,
                rereviewQueued,
                rereviewUndecided,
                handoffUndecided,
              })),
            ),
          ),
        ),
      ),
    ),
  );
}

// 2つの判定が、別々に決めていたときの決まり。状態を足したら、両方の扱いを書くことを、型が求める。
const SEPARATE_RULES: Readonly<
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
    held: ({ rereviewUndecided, handoffUndecided, findingFixWait }) =>
      rereviewUndecided || handoffUndecided || findingFixWait !== null,
    stage: ({ findingFixWait }) => findingFixWait,
  },
  on_hold: { held: () => false, stage: () => null },
  failed: { held: () => false, stage: () => null },
  awaiting_children: { held: () => false, stage: () => null },
  merge_checking: { held: () => false, stage: () => null },
  done: { held: () => false, stage: () => null },
  canceled: { held: () => false, stage: () => null },
};

function heldBefore(records: Records): boolean {
  if (records.requestStarts !== null) return true;
  return (
    records.status !== null && SEPARATE_RULES[records.status].held(records)
  );
}

function stageBefore(records: Records): ReviewResultStage | null {
  return records.status === null
    ? null
    : SEPARATE_RULES[records.status].stage(records);
}

describe("every combination of the review and the change request", () => {
  test.each([
    ["the facts that the checkable list reads", factsOfCheckable],
    ["every fact", everyFact],
  ])("holds the same pull requests as before, from %s", (_, factsOf) => {
    const changed = allRecords().filter(
      (records) =>
        (judgePullRequestWait(factsOf(records)) !== null) !==
        heldBefore(records),
    );

    expect(changed).toEqual([]);
  });

  test.each([
    ["the facts that the review result reads", factsOfStage],
    ["every fact", everyFact],
  ])("tells the same stage as before, from %s", (_, factsOf) => {
    const changed = allRecords().filter(
      (records) =>
        reviewResultStageOf(judgePullRequestWait(factsOf(records))) !==
        stageBefore(records),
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
});

describe("judgePullRequestWait", () => {
  test("waits for nothing without a review and a change request", () => {
    expect(judgePullRequestWait(everyFact(QUIET))).toBeNull();
  });

  test.each<[Partial<Records>, string, "person" | "factory"]>([
    [{ status: "running" }, "reviewing", "factory"],
    [{ status: "todo", startsByItself: true }, "review_queued", "factory"],
    [
      { status: "todo", startsByItself: true, rereviewQueued: true },
      "rereview_pending",
      "factory",
    ],
    [{ status: "todo" }, "review_blocked", "person"],
    [{ status: "paused" }, "review_paused", "person"],
    [{ status: "awaiting_input" }, "review_awaiting_input", "person"],
    [
      { status: "in_review", rereviewUndecided: true },
      "rereview_undecided",
      "factory",
    ],
    [
      { status: "reported", rereviewUndecided: true, handoffUndecided: true },
      "rereview_undecided",
      "factory",
    ],
    [
      { status: "reported", handoffUndecided: true },
      "handoff_undecided",
      "factory",
    ],
    [{ requestStarts: true }, "change_request_queued", "factory"],
    [{ requestStarts: false }, "change_request_blocked", "person"],
  ])("tells what %o waits for, and who moves it", (records, reason, actor) => {
    const wait = judgePullRequestWait(everyFact({ ...QUIET, ...records }));

    expect<unknown>(wait).toEqual({ reason, actor });
  });

  test.each(FINDING_FIX_WAITS)(
    "tells that the factory moves a reported review that waits (%s)",
    (findingFixWait) => {
      const wait = judgePullRequestWait(
        everyFact({ ...QUIET, status: "reported", findingFixWait }),
      );

      expect(wait).toEqual({ reason: findingFixWait, actor: "factory" });
    },
  );

  test("tells the wait of the review before the change request", () => {
    const wait = judgePullRequestWait(
      everyFact({ ...QUIET, status: "running", requestStarts: false }),
    );

    expect(wait?.reason).toBe("reviewing");
  });

  test("does not say that a queued review starts when nobody read it", () => {
    const wait = judgePullRequestWait(
      factsOfCheckable({ ...QUIET, status: "todo", startsByItself: true }),
    );

    expect(wait).toEqual({ reason: "review_blocked", actor: "person" });
  });
});
