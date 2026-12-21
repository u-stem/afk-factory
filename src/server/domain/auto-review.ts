import {
  changeSizeFloorText,
  changeSizeKeyOf,
} from "@/server/domain/change-size";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { isOneOf } from "@/server/domain/is-one-of";
import type { RiskAssessment } from "@/server/domain/risk-tier";

/**
 * ファクトリーが作った PR に、PR 後のレビューを自動で頼んだ理由の鍵。保存する値なので、決めた名前を変えない。
 *
 * - `high_risk`: 危険度が高(`assessRisk`)
 * - `many_lines`: 変わった行が200行以上。境界は、変更の大きさの区分(`changeSizeKeyOf`)をそのまま使う
 *
 * 鍵に数字を入れない。境界を変えても、保存した鍵が嘘にならないため。
 */
export const AUTO_REVIEW_REASONS = ["high_risk", "many_lines"] as const;

/** PR 後のレビューを自動で頼んだ理由の鍵。 */
export type AutoReviewReason = (typeof AUTO_REVIEW_REASONS)[number];

/**
 * 値が、自動で頼んだ理由の鍵かを答える。
 *
 * @param value 保存した値など、鍵かどうか分からない文字列。
 */
export function isAutoReviewReason(value: string): value is AutoReviewReason {
  return isOneOf(AUTO_REVIEW_REASONS, value);
}

/**
 * ファクトリーが作った PR に、PR 後のレビューを自動で頼むかを、理由の並びで決める。決まりは固定で、エージェントの判断は入れない。
 *
 * 危険度の決め方と、変更の大きさの区分は、ここでは変えずに読むだけにする。
 * 危険度の中は、既存のテストを1行変えただけでも付くので、理由にしない。
 *
 * @param risk 実行が決めた危険度。
 * @param summary 危険度を決めたのと同じ差分の要約。
 * @returns 頼む理由。`AUTO_REVIEW_REASONS` の並びで返す。空なら頼まない。
 */
export function autoReviewReasons(
  risk: RiskAssessment,
  summary: ChangeSummary,
): readonly AutoReviewReason[] {
  const size = changeSizeKeyOf(summary);
  return [
    ...(risk.tier === "high" ? (["high_risk"] as const) : []),
    ...(size === "200_to_499" || size === "500_or_more"
      ? (["many_lines"] as const)
      : []),
  ];
}

/**
 * 理由の鍵の、人に見せる短い名前を返す。API の `reason` と、画面と `afkctl` が、同じ名前を使う。
 *
 * @param reason 自動で頼んだ理由の鍵。
 * @returns 名詞の短い名前。行の境界の数字は、変更の大きさの区分の定義から作る。
 */
export function autoReviewReasonLabel(reason: AutoReviewReason): string {
  return reason === "high_risk" ? "危険度が高" : changeSizeFloorText();
}
