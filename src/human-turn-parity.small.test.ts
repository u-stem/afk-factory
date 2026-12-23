// 「おかえり」の要約の「あなたの番」(`humanTurnOf`)が、画面の「要対応」のタブ(`tabOfItem`)と、
// 通知の元の「人の出番」(`Attention`)から、食い違わないことを確かめる。
// 画面の決め方と、サーバーの決め方を、別々に持つので、ここで突き合わせる。
import { describe, expect, test } from "bun:test";

import { tabOfItem } from "@/client/lib/list-tabs";
import type { Attention } from "@/server/application/attention";
import type {
  FindingFixWait,
  ReviewResultStage,
} from "@/server/domain/finding-fix-status";
import { humanTurnOf, type HumanTurnSource } from "@/server/domain/human-turn";
import { POST_MERGE_PROBLEMS } from "@/server/domain/post-merge";
import {
  PAUSE_REASONS,
  type PauseReason,
  STOP_RESUME_STATES,
} from "@/server/domain/run";
import { WORK_ITEM_STATUSES } from "@/server/domain/work-item";

const RESUME_REQUESTED_AT = new Date("2026-12-20T00:00:00.000Z");

const FIX_WAITS = [
  "handoff_pending",
  "fix_queued",
  "fix_usage_threshold",
  "fix_usage_limit",
  "fix_running",
  "rereview_pending",
] as const satisfies readonly FindingFixWait[];

const REVIEW_RESULT_STAGES = [
  "reviewing",
  "review_queued",
  ...FIX_WAITS,
] as const satisfies readonly ReviewResultStage[];

// 決める材料の、すべての組み合わせ。
function allSources(): readonly HumanTurnSource[] {
  const runs: HumanTurnSource["run"][] = [
    null,
    ...PAUSE_REASONS.flatMap((pauseReason: PauseReason) =>
      [null, RESUME_REQUESTED_AT].map((resumeRequestedAt) => ({
        pauseReason,
        resumeRequestedAt,
      })),
    ),
  ];
  const sources: HumanTurnSource[] = [];
  for (const status of WORK_ITEM_STATUSES) {
    for (const postMergeProblem of [null, ...POST_MERGE_PROBLEMS]) {
      for (const findingFixWait of [null, ...FIX_WAITS]) {
        for (const reviewResultWait of [
          null,
          ...REVIEW_RESULT_STAGES.map((stage) => ({
            stage,
            reviewNumber: 125,
          })),
        ]) {
          for (const inputState of [null, "unanswered", "queued"] as const) {
            for (const stopResume of STOP_RESUME_STATES) {
              for (const run of runs) {
                sources.push({
                  status,
                  postMergeProblem,
                  findingFixWait,
                  reviewResultWait,
                  inputState,
                  stopResume,
                  run,
                });
              }
            }
          }
        }
      }
    }
  }
  return sources;
}

describe("a human turn and the attention tab", () => {
  const turns = allSources().filter((item) => humanTurnOf(item) !== null);

  test("covers every status that can be a turn", () => {
    expect(new Set(turns.map((item) => item.status))).toEqual(
      new Set([
        "in_review",
        "reported",
        "awaiting_input",
        "failed",
        "merge_checking",
        "paused",
      ]),
    );
  });

  test("never makes a turn of an item outside the attention tab", () => {
    const outside = turns.filter(
      (item) => tabOfItem({ ...item, childrenProgress: null }) !== "attention",
    );

    expect(outside).toEqual([]);
  });

  test("never makes a turn of a pull request that waits for its review", () => {
    const waiting = turns.filter(
      (item) => item.status === "in_review" && item.reviewResultWait !== null,
    );

    expect(waiting).toEqual([]);
  });
});

// 項目を指す人の出番。
type ItemAttentionKind = Extract<
  Attention,
  { readonly workItemId: string }
>["kind"];

type AttentionCase =
  | {
      /** 出番が現れるときの、項目の状態。 */
      readonly item: HumanTurnSource;
    }
  | {
      /** 人の番に入らない理由。 */
      readonly exception: string;
    };

function item(overrides: Partial<HumanTurnSource>): { item: HumanTurnSource } {
  return {
    item: {
      status: "todo",
      postMergeProblem: null,
      findingFixWait: null,
      reviewResultWait: null,
      inputState: null,
      stopResume: "none",
      run: null,
      ...overrides,
    },
  };
}

const IN_REVIEW = item({ status: "in_review" });

// 人の出番の種類ごとに、出番が現れるときの項目の状態か、人の番に入らない理由を書く。
// 種類を足すと、ここに書くまで型の検査が失敗する。
const CASES: Record<ItemAttentionKind, AttentionCase> = {
  decision_needed: item({
    status: "paused",
    run: { pauseReason: "ci_files_changed", resumeRequestedAt: null },
  }),
  input_needed: item({ status: "awaiting_input", inputState: "unanswered" }),
  repeated_failure: {
    exception:
      "項目は、失敗の後にやり直して、どの状態にもなりうる。繰り返しの知らせは、項目の今の番とは別である",
  },
  change_request_failed: IN_REVIEW,
  change_request_answered: IN_REVIEW,
  change_request_declined: IN_REVIEW,
  comment_intake_paused: IN_REVIEW,
  investigation_reported: item({ status: "reported" }),
  review_reported: item({ status: "reported" }),
  reply_held: IN_REVIEW,
  pull_request_conflicting: IN_REVIEW,
  issue_changed: {
    exception:
      "何も止まっていない知らせで、終わっていない項目のどの状態でも出る。人の番とは別である",
  },
  post_merge_problem: item({
    status: "merge_checking",
    postMergeProblem: "ci_failed",
  }),
};

describe("a human attention and a human turn", () => {
  const withItem = Object.entries(CASES).flatMap(([kind, value]) =>
    "item" in value ? [[kind, value.item] as const] : [],
  );

  test.each(withItem)("makes a turn of the item behind %s", (_kind, source) => {
    expect(humanTurnOf(source)).not.toBeNull();
  });

  test("gives every exception a reason", () => {
    const reasons = Object.values(CASES).flatMap((value) =>
      "exception" in value ? [value.exception] : [],
    );

    expect(reasons.every((reason) => reason.length > 0)).toBe(true);
  });
});
