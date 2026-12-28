import type { ReviewFinding } from "@/shared/api-types";
import type { FindingOutcome } from "@/shared/finding-fix-text";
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

/**
 * 元のタスクに渡した指摘の結果の行の名前。画面の「統計」だけが使う。
 *
 * どの行も、その行だけで意味が通るよう、「指摘」を含める。
 * 結果の言葉は、`afkctl metrics` の表の列と同じ(`FINDING_OUTCOME_LABELS`)で、後ろに「の指摘」を続ける。
 * 状態なし(`undetermined`)の行は、画面に出さない。渡した指摘の件数との差で分かる。
 */
export const FINDING_OUTCOME_ROW_LABELS = {
  fixed: "修正済みの指摘",
  declined: "見送りの指摘",
  answered: "回答済みの指摘",
  failed: "修正に失敗した指摘",
  fixing: "修正中の指摘",
} as const satisfies Record<Exclude<FindingOutcome, "undetermined">, string>;
