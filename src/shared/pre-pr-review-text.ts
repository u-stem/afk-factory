import type { Run } from "@/shared/api-types";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";

/** 実行の PR 前のレビューの記録1件。API の実行の `prePrReviews` である。 */
export type PrePrReviewView = Run["prePrReviews"][number];

/** PR 前のレビューの名前。画面と `afkctl show` が、同じ言葉を使う。 */
export const PRE_PR_REVIEW_LABEL = "PR 前のレビュー";

/** PR 前のレビューの、パスのない指摘の場所の言葉。まだ PR がないので、「PR 全体」とは言わない。 */
export const PRE_PR_REVIEW_WHOLE_TEXT = "変更全体";

/**
 * 設定が切れていたのに、レビューの対象にした理由ごとの言葉。理由は、サーバーの `PRE_PR_REVIEW_FORCED_REASONS`(src/server/domain/pre-pr-review.ts)と同じである。
 *
 * 見送りと失敗の記録にも付くので、「実施」とは言わず、「対象」と言う。画面と `afkctl show` は、`prePrReviewResultWithNote` で、同じ言葉を使う。
 * 理由が増えたら、型検査が言葉を足すまで通らない。
 */
const FORCED_TEXTS = {
  risk: "危険度が高いため対象（設定は切）",
  requirements: "受け入れ条件があるため対象（設定は切）",
} as const satisfies Record<
  NonNullable<PrePrReviewView["forcedReason"]>,
  string
>;

// 見送りと失敗の理由の文。サーバーの理由の値(`src/server/domain/pre-pr-review.ts`)ごとに持つ。値が増えたら、型検査が文を足すまで通らない。
const REASON_TEXTS = {
  empty_diff: "変更がなかったため",
  budget_short: "実行の金額の残りが足りなかったため",
  time_short: "実行の時間の残りが足りなかったため",
  diff_unreadable: "変更の差分を読めなかったため",
  budget_cap: "レビューの金額の上限に達したため",
  time_cap: "レビューの時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  extension_mismatch: "拡張のファイルが書いた後に変わっていたため",
  agent_error: "エージェントの起動が終わらなかったため",
  no_report: "決まった形の報告が得られなかったため",
  unreadable_record: "保存した報告を読み込めなかったため",
} as const satisfies Record<NonNullable<PrePrReviewView["reason"]>, string>;

function prePrReviewReasonText(
  reason: NonNullable<PrePrReviewView["reason"]>,
): string {
  return REASON_TEXTS[reason];
}

/**
 * PR 前のレビューの結果を、名前なしの1つの句にする。
 *
 * レビューしたときは、指摘の数と、直す必要のある指摘(`must`)の数を言う。指摘がなければ「指摘なし」である。
 * 長さか件数の上限で省いた分があるときは、「以上」を付ける。省いた分に、指摘があるかもしれないため。
 * 見送ったときと、終えられなかったときは、その結果と理由を言う。指摘の文と概要は、ここに入れない。エージェントが書いた文である。
 *
 * @param review 記録の、結果と、理由と、報告。
 */
export function prePrReviewResultText(
  review: Pick<PrePrReviewView, "outcome" | "reason" | "report">,
): string {
  if (review.outcome === "reviewed" && review.report !== null) {
    const { findings, truncated } = review.report;
    if (findings.length === 0 && !truncated) return "指摘なし";
    const musts = findings.filter((finding) => finding.label === "must").length;
    const count = `指摘 ${findings.length} 件${truncated ? "以上" : ""}`;
    return musts === 0
      ? count
      : `${count}（${REVIEW_FINDING_LABEL_TEXT.must} ${musts}）`;
  }
  const name = review.outcome === "skipped" ? "見送り" : "失敗";
  return review.reason === null
    ? name
    : `${name}（${prePrReviewReasonText(review.reason)}）`;
}

/**
 * PR 前のレビューの結果の句に、設定が切れていたのに対象にした理由を添える。
 *
 * 理由を持つ記録(`forcedReason`)だけ、結果の後ろに「 · 」で続けて、理由の言葉(`FORCED_TEXTS`)を添える。
 * 画面(`prePrReviewLine`)と `afkctl show` が、この関数で同じ句を作る。
 *
 * @param review 記録の、結果と、理由と、報告と、対象にした理由。
 */
export function prePrReviewResultWithNote(
  review: Pick<
    PrePrReviewView,
    "outcome" | "reason" | "report" | "forcedReason"
  >,
): string {
  const result = prePrReviewResultText(review);
  return review.forcedReason === null
    ? result
    : `${result} · ${FORCED_TEXTS[review.forcedReason]}`;
}

/**
 * PR 前のレビューの結果を、名前を付けた1行にする。
 *
 * @param review 記録の、結果と、理由と、報告と、対象にした理由。
 * @returns 名前、「: 」、結果の句(`prePrReviewResultWithNote`)の順の1行。
 */
export function prePrReviewLine(
  review: Pick<
    PrePrReviewView,
    "outcome" | "reason" | "report" | "forcedReason"
  >,
): string {
  return `${PRE_PR_REVIEW_LABEL}: ${prePrReviewResultWithNote(review)}`;
}
