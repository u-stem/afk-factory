import type { ReviewFinding } from "@/shared/api-types";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";

/**
 * 画面の「統計」だけが使う、レビューの数字の名前。
 *
 * 画面は、内訳も普通の行に並べ、字下げしない。1行だけで意味が通るよう、数えるものを名前に含める。
 * `afkctl metrics` と同じ名前で呼ぶものは、`src/shared/metrics-text.ts` の `REVIEW_METRIC_LABELS` にある。
 */
export const REVIEW_ROW_LABELS = {
  executedCount: "コードを動かしたレビュー",
  readOnlyCount: "読むだけのレビュー",
  costUsdPerExecutedReview: "コードを動かしたレビューの費用",
  costUsdPerReadOnlyReview: "読むだけのレビューの費用",
  findingBase: "指摘を数えたレビュー",
} as const;

/**
 * 「レビュー」のタブの、大きな数字の名前と、割合の小さな行の名前。
 *
 * 画面の「統計」だけが使う。割合の数字は、「%」と「7 / 12」の形が割合だと言うので、名前に「割合」を付けない。
 * `afkctl metrics` と同じ名前で呼ぶものは、`src/shared/metrics-text.ts` の `REVIEW_METRIC_LABELS` にある。
 * 小さな行の名前は、分母のレビューを短く言う。分母が「指摘を数えたレビュー」であることは、明細の同じ名前の行が言う。
 */
export const REVIEW_TILE_LABELS = {
  withoutFindings: "指摘のないレビュー",
  ratioNoun: "レビュー",
} as const;

/**
 * `must` の指摘が1件以上あったレビューの、大きな数字の名前を作る(「MUST のあるレビュー」)。
 *
 * @returns 数字の名前。
 */
export function reviewWithMustTileLabel(): string {
  return `${REVIEW_FINDING_LABEL_TEXT.must} のあるレビュー`;
}

/**
 * 指摘の印ごとの件数の行の名前を作る(「MUST の指摘」)。
 *
 * @param label 指摘の印。
 * @returns 行の名前。
 */
export function reviewFindingRowLabel(label: ReviewFinding["label"]): string {
  return `${REVIEW_FINDING_LABEL_TEXT[label]} の指摘`;
}
