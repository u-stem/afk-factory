import { judgeChangeRequest } from "@/server/domain/change-request";
import type { PullRequestState } from "@/server/domain/pull-request-intake";
import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { ReviewPostState } from "@/server/domain/review-post";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

/**
 * 指摘を渡さなかった理由。判断の記録(`review_handoffs.outcome`)に書き、画面が一行の文にする。
 *
 * - `no_findings`: 報告に指摘がない
 * - `incomplete_report`: 最後まで終えた決まった形の報告でない(動かさずに終えた、決まった形にならなかった、読み戻せない)
 * - `setting_off`: 設定の「指摘の自動修正」が切れている
 * - `review_closed`: レビューの項目が、完了か中止になった
 * - `not_factory_pull_request`: ファクトリーが作った PR でない
 * - `origin_unverified`: 元の項目の PR が、レビューした PR と同じリポジトリのものだと、GitHub の ID で確かめられない
 * - `not_current_pull_request`: レビューした PR が、元の項目の今の PR でないか、このレビューが、その PR のいちばん新しいレビューでない
 * - `untrusted_chain`: レビューの結果に、ほかの人の文が混ざりうる(読むだけの方式か、ほかの人の返信を受けた連なり)
 * - `post_discarded`: 下書きで書いたレビューを、利用者が捨てた
 * - `origin_not_in_review`: 元の項目が、修正依頼を受けられる状態(確認待ち)でない
 * - `pull_request_unreadable`: GitHub が PR を返さない(見つからない、権限がない)
 * - `pull_request_closed`: PR が、閉じられたか、マージされた
 * - `label_missing`: レビューを頼んだラベルが、PR から外された
 * - `label_not_yours`: ラベルが、利用者が付けたものと確かめられない
 * - `head_moved`: PR の先頭が、レビューした版と違う
 * - `head_unknown`: ファクトリーが最後に push したコミットの記録がない
 * - `limit_reached`: PR の自動の修正が、上限(`FINDING_FIX_LIMIT`)に達している
 * - `request_full`: 元の項目に並んでいる依頼に、指摘の数だけの空きがない
 * - `before_handoff`: 指摘を渡す機能の前に終えたレビューである
 */
export const HANDOFF_REFUSALS = [
  "no_findings",
  "incomplete_report",
  "setting_off",
  "review_closed",
  "not_factory_pull_request",
  "origin_unverified",
  "not_current_pull_request",
  "untrusted_chain",
  "post_discarded",
  "origin_not_in_review",
  "pull_request_unreadable",
  "pull_request_closed",
  "label_missing",
  "label_not_yours",
  "head_moved",
  "head_unknown",
  "limit_reached",
  "request_full",
  "before_handoff",
] as const;

/** 指摘を渡さなかった理由(`HANDOFF_REFUSALS`)。 */
export type HandoffRefusal = (typeof HANDOFF_REFUSALS)[number];

/** 指摘を渡したか。渡したとき(`handed_off`)と、渡さなかった理由。 */
export type HandoffOutcome = "handed_off" | HandoffRefusal;

/**
 * 値が `HandoffOutcome` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isHandoffOutcome(value: string): value is HandoffOutcome {
  return (
    value === "handed_off" ||
    HANDOFF_REFUSALS.some((refusal) => refusal === value)
  );
}

/**
 * レビューの投稿が、指摘を渡す判断を待たせるかを答える。
 *
 * 渡すかは、投稿が片付いてから決める。下書きで書いたレビューは、利用者が先に読むので、送るまで待つ。
 * 片付いたもの(`posted`、`held`、`skipped`、`failed`)と、投稿の記録がなく、投稿が切れているものは、渡す判断に進む。渡すかは、投稿に頼らないため。
 * 書き込みの途中か、結果が分からないか、待っている投稿は、待つ。利用者が下書きを捨てたときは、渡さない。
 *
 * @param post 投稿の記録の状態。記録がなければ null。
 * @param postingOn 設定の「レビューの投稿」が入っているか。
 * @returns 判断に進めるなら `settled`。待つなら `waiting`。捨てたなら `discarded`。
 */
export function postStandingForHandoff(
  post: ReviewPostState | null,
  postingOn: boolean,
): "settled" | "waiting" | "discarded" {
  if (post === null) return postingOn ? "waiting" : "settled";
  switch (post) {
    case "posted":
    case "held":
    case "skipped":
    case "failed":
      return "settled";
    case "discarded":
      return "discarded";
    case "waiting_pending_review":
    case "posting":
    case "posted_draft":
    case "unknown":
      return "waiting";
  }
}

/** 記録だけから決める、指摘を渡す判断の材料。GitHub は読まない。 */
export type HandoffRecordFacts = {
  readonly report: ReviewReport | null;
  readonly settings: { readonly reviewFindingFix: boolean };
  /** レビューの項目(R)の状態。 */
  readonly reviewStatus: WorkItemStatus;
  /** レビューした PR を作った項目。結べなければ null。 */
  readonly origin: OriginFacts | null;
  /** レビューの連なりに、ほかの人の文が混ざらないと言えるか(`PreviousReview.trusted` と同じ決まり)。 */
  readonly trusted: boolean;
  /** 投稿の状態(`postStandingForHandoff`)。 */
  readonly post: "settled" | "waiting" | "discarded";
  /** これまでに指摘を渡した回数(`findingFixRounds`)。 */
  readonly rounds: number;
  /** ファクトリーが、PR に最後に push したコミット。記録がなければ null。 */
  readonly lastPushedSha: string | null;
};

/** 元の項目(O)についての材料。 */
type OriginFacts = {
  /** PR の GitHub の ID で、リポジトリを確かめられたか。 */
  readonly verified: boolean;
  /** レビューした PR が、元の項目の今の PR で、このレビューが、その PR のいちばん新しいレビューか。 */
  readonly current: boolean;
  readonly status: WorkItemStatus;
  readonly kind: WorkItemKind;
};

/** 判断の結果。 */
export type HandoffVerdict =
  | { readonly kind: "refuse"; readonly reason: HandoffRefusal }
  /** まだ決められない。投稿が片付くのを待つ。何も書かない。 */
  | { readonly kind: "wait" }
  /** 記録からは渡してよい。GitHub で PR を読んで、続きを確かめる。`report` は、渡す指摘を持つ報告。 */
  | { readonly kind: "read_pull_request"; readonly report: ReviewReport };

/**
 * ファクトリーが作った PR のレビューの指摘を、元の項目に渡すかを、保存した記録から決める。
 *
 * 次の順に確かめ、最初に外れたものを理由にする。理由は、判断の記録に残り、画面が出す。
 * 1. 報告が、最後まで終えた決まった形で、指摘を持つ
 * 2. 設定の「指摘の自動修正」が入っている
 * 3. レビューの項目が、確認待ちである(完了と中止は渡さない)
 * 4. 元の項目が結べて、PR の GitHub の ID で確かめられ、元の項目の今の PR のいちばん新しいレビューである
 * 5. レビューの連なりが、信頼できる(`trusted`)
 * 6. 投稿が片付いている(下書きを利用者が捨てたら渡さない。書き込みの途中や下書きは待つ)
 * 7. 元の項目が、修正依頼を受けられる(`judgeChangeRequest`)
 * 8. ファクトリーが最後に push したコミットが、レビューした版である
 * 9. PR の自動の修正が、上限(`FINDING_FIX_LIMIT`)に達していない
 * 「PR のレビュー」が切れている間は、この判断を流さない(呼ぶ側が止める)。
 *
 * @param facts 記録から読んだ材料。
 * @returns 渡さない理由か、待つか、PR を読んで続きを確かめるか。
 */
export function judgeHandoffFromRecords(
  facts: HandoffRecordFacts,
): HandoffVerdict {
  const { report, origin } = facts;
  if (report === null || report.outcome !== "reviewed" || report.unstructured) {
    return { kind: "refuse", reason: "incomplete_report" };
  }
  if (report.findings.length === 0) {
    return { kind: "refuse", reason: "no_findings" };
  }
  if (!facts.settings.reviewFindingFix) {
    return { kind: "refuse", reason: "setting_off" };
  }
  if (facts.reviewStatus !== "reported") {
    return { kind: "refuse", reason: "review_closed" };
  }
  if (origin === null) {
    return { kind: "refuse", reason: "not_factory_pull_request" };
  }
  if (!origin.verified) {
    return { kind: "refuse", reason: "origin_unverified" };
  }
  if (!origin.current) {
    return { kind: "refuse", reason: "not_current_pull_request" };
  }
  if (!facts.trusted) {
    return { kind: "refuse", reason: "untrusted_chain" };
  }
  if (facts.post === "discarded") {
    return { kind: "refuse", reason: "post_discarded" };
  }
  if (facts.post === "waiting") return { kind: "wait" };
  if (!judgeChangeRequest(origin).ok) {
    return { kind: "refuse", reason: "origin_not_in_review" };
  }
  if (facts.lastPushedSha === null) {
    return { kind: "refuse", reason: "head_unknown" };
  }
  if (facts.lastPushedSha !== report.headSha) {
    return { kind: "refuse", reason: "head_moved" };
  }
  if (facts.rounds >= FINDING_FIX_LIMIT) {
    return { kind: "refuse", reason: "limit_reached" };
  }
  return { kind: "read_pull_request", report };
}

/**
 * GitHub で読み直した PR から、指摘を渡してよいかを決める。
 *
 * PR が開いていて、レビューを頼んだラベルが今も付いていて、先頭がレビューした版のままであることを求める。
 *
 * @param input `pullRequest` は読み直した PR(`state` は状態、`headSha` は先頭)。`label` は、ラベルを確かめた結果。`reviewedHeadSha` はレビューした先頭。
 * @returns 渡してよければ null。渡さなければ理由。
 */
export function judgeHandoffFromPullRequest(input: {
  readonly pullRequest: {
    readonly state: PullRequestState;
    readonly headSha: string;
  } | null;
  readonly label: "trusted" | "label_missing" | "label_not_yours";
  readonly reviewedHeadSha: string;
}): HandoffRefusal | null {
  if (input.pullRequest === null) return "pull_request_unreadable";
  if (input.pullRequest.state !== "open") return "pull_request_closed";
  if (input.label !== "trusted") return input.label;
  if (input.pullRequest.headSha !== input.reviewedHeadSha) return "head_moved";
  return null;
}
