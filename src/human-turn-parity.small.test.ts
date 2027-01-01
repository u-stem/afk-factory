// 「おかえり」の要約の「あなたの番」(`humanTurnOf`)が、詳細の状態のラベルの強さ(`statusToneOf`)と、
// 通知の元の「人の出番」(`Attention`)から、食い違わないことを確かめる。
// 画面の決め方と、サーバーの決め方を、別々に持つので、ここで突き合わせる。
import { describe, expect, test } from "bun:test";

import {
  type StatusTone,
  statusToneOf,
} from "@/client/features/work-items/lib/status-tone";
import type { Attention } from "@/server/application/attention";
import { FINDING_FIX_WAITS } from "@/server/domain/finding-fix-status";
import { humanTurnOf, type HumanTurnSource } from "@/server/domain/human-turn";
import { POST_MERGE_PROBLEMS } from "@/server/domain/post-merge";
import type { FactoryWait } from "@/server/domain/pull-request-wait";
import {
  PAUSE_REASONS,
  type PauseReason,
  STOP_RESUME_STATES,
} from "@/server/domain/run";
import { WORK_ITEM_STATUSES } from "@/server/domain/work-item";

const RESUME_REQUESTED_AT = new Date("2026-12-20T00:00:00.000Z");

// ファクトリーが進めるのを待つ PR の、すべての理由。理由を足すと、ここに書くまで型の検査が失敗する。
const FACTORY_WAITS: Readonly<Record<FactoryWait["reason"], FactoryWait>> = {
  reviewing: { reason: "reviewing", reviewNumber: 125 },
  review_queued: { reason: "review_queued", reviewNumber: 125 },
  handoff_pending: { reason: "handoff_pending", reviewNumber: 125 },
  fix_queued: { reason: "fix_queued", reviewNumber: 125 },
  fix_update_hold: { reason: "fix_update_hold", reviewNumber: 125 },
  fix_update_pending: { reason: "fix_update_pending", reviewNumber: 125 },
  fix_usage_threshold: { reason: "fix_usage_threshold", reviewNumber: 125 },
  fix_usage_limit: { reason: "fix_usage_limit", reviewNumber: 125 },
  fix_running: { reason: "fix_running", reviewNumber: 125 },
  rereview_pending: { reason: "rereview_pending", reviewNumber: 125 },
  review_blocked: { reason: "review_blocked", reviewNumber: 125 },
  review_paused: { reason: "review_paused", reviewNumber: 125 },
  review_awaiting_input: { reason: "review_awaiting_input", reviewNumber: 125 },
  rereview_undecided: { reason: "rereview_undecided", reviewNumber: 125 },
  handoff_undecided: { reason: "handoff_undecided", reviewNumber: 125 },
  review_post_pending: { reason: "review_post_pending", reviewNumber: 125 },
  change_request_queued: {
    reason: "change_request_queued",
    reviewNumber: null,
  },
  ci_repairing: { reason: "ci_repairing", reviewNumber: null },
};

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
      for (const findingFixWait of [null, ...FINDING_FIX_WAITS]) {
        for (const factoryWait of [null, ...Object.values(FACTORY_WAITS)]) {
          for (const inputState of [null, "unanswered", "queued"] as const) {
            for (const stopResume of STOP_RESUME_STATES) {
              for (const run of runs) {
                sources.push({
                  status,
                  postMergeProblem,
                  findingFixWait,
                  factoryWait,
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

// 詳細の状態のラベルの強さ。
function toneOf(item: HumanTurnSource): StatusTone {
  return statusToneOf(
    { ...item, childrenProgress: null },
    item.run === null
      ? undefined
      : { resumeRequested: item.run.resumeRequestedAt !== null },
  );
}

describe("a human turn and the label of the status", () => {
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

  test("never makes a turn of an item whose label does not call the person", () => {
    const quiet = turns.filter((item) => toneOf(item) !== "call");

    expect(quiet).toEqual([]);
  });

  test("never makes a turn of a pull request that the factory moves", () => {
    const waiting = turns.filter(
      (item) => item.status === "in_review" && item.factoryWait !== null,
    );

    expect(waiting).toEqual([]);
  });

  // PR の確認待ちは、どちらの向きにも食い違わない。違ってよい場面は、今はない。
  // ほかの状態は、ラベルが人を呼んでも、人の番でないものがある(答えた後の入力待ちなど)ので、上の片方の向きだけを確かめる。
  test("makes a turn of a pull request exactly when its label calls the person", () => {
    const different = allSources().filter(
      (item) =>
        item.status === "in_review" &&
        (toneOf(item) === "call") !== (humanTurnOf(item) !== null),
    );

    expect(different).toEqual([]);
  });
});

// タスクを指す人の出番。
type ItemAttentionKind = Extract<
  Attention,
  { readonly workItemId: string }
>["kind"];

type AttentionCase =
  | {
      /** 出番が現れるときの、タスクの状態。 */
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
      factoryWait: null,
      inputState: null,
      stopResume: "none",
      run: null,
      ...overrides,
    },
  };
}

const IN_REVIEW = item({ status: "in_review" });

// 人の出番の種類ごとに、出番が現れるときのタスクの状態か、人の番に入らない理由を書く。
// 種類を足すと、ここに書くまで型の検査が失敗する。
const CASES: Record<ItemAttentionKind, AttentionCase> = {
  decision_needed: item({
    status: "paused",
    run: { pauseReason: "ci_files_changed", resumeRequestedAt: null },
  }),
  input_needed: item({ status: "awaiting_input", inputState: "unanswered" }),
  repeated_failure: {
    exception:
      "タスクは、失敗の後にやり直して、どの状態にもなりうる。繰り返しの知らせは、タスクの今の番とは別である",
  },
  change_request_failed: IN_REVIEW,
  change_request_answered: IN_REVIEW,
  change_request_declined: IN_REVIEW,
  comment_intake_paused: IN_REVIEW,
  investigation_reported: item({ status: "reported" }),
  review_reported: item({ status: "reported" }),
  reply_held: IN_REVIEW,
  pull_request_conflicting: IN_REVIEW,
  pull_request_ci_failed: IN_REVIEW,
  issue_changed: {
    exception:
      "何も止まっていない知らせで、終わっていないタスクのどの状態でも出る。人の番とは別である",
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
