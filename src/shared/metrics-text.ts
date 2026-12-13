import type { ReviewFinding } from "@/shared/api-types";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";

/**
 * 期間の数字の名前。`afkctl metrics` と、画面の「統計」が、同じ数字を同じ名前で呼ぶために、ここに1つだけ持つ。
 *
 * どの数字を、どの期間に、どう数えるかの SSOT は `docs/guide/metrics.md` にある。ここは名前だけを持つ。
 * 画面だけが使う言葉(節の見出し、凡例など)は、ここに置かない。
 */
export const METRIC_LABELS = {
  pullRequestCount: "PR の件数",
  mergedCount: "マージした",
  closedCount: "閉じた",
  mergedUntouched: "人の手を入れずにマージ",
  mergedWithoutHumanCommits: "人がコミットを足さずにマージ",
  revertedMerges: "マージ後に revert された割合",
  postMergeCiFailures: "マージ後の CI が失敗した割合",
  laterDefects: "後から不具合が見つかった割合",
  averageFixCount: "直しの回数の平均",
  stoppedRuns: "止まった割合",
  retryCount: "やり直した回数",
  medianMsToPullRequest: "登録から PR までの時間の中央値",
  medianMsInReview: "確認待ちの時間の中央値",
  costUsdPerMerge: "マージ1件あたりの費用",
  activeMsPerMerge: "マージ1件あたりの動いていた時間",
} as const;

/**
 * レビューの数字の名前。`afkctl metrics` と画面の「統計」が、同じ数字を同じ名前で呼ぶ。
 *
 * 内訳の行の名前は、画面では字下げせず、普通の行に並べるので、1行だけで意味が通る名前にする。
 * `afkctl metrics` は、内訳を字下げした行に、短い名前(「読むだけ」など)で出す。短い名前は、あちらが持つ。
 */
export const REVIEW_METRIC_LABELS = {
  count: "レビューの回数",
  executedCount: "コードを動かしたレビュー",
  readOnlyCount: "読むだけのレビュー",
  costUsdPerReview: "レビュー1回あたりの費用",
  costUsdPerExecutedReview: "コードを動かしたレビューの費用",
  costUsdPerReadOnlyReview: "読むだけのレビューの費用",
  activeMsPerReview: "レビュー1回あたりの動いていた時間",
  findingTotal: "指摘の件数",
  withoutFindings: "指摘のないレビューの割合",
} as const;

/**
 * 指摘の印ごとの件数の行の名前を作る(「MUST の指摘」)。
 * 画面の「統計」が使う。
 *
 * @param label 指摘の印。
 * @returns 行の名前。
 */
export function reviewFindingRowLabel(label: ReviewFinding["label"]): string {
  return `${REVIEW_FINDING_LABEL_TEXT[label]} の指摘`;
}

/**
 * `must` の指摘が1件以上あったレビューの割合の名前を作る。
 * `afkctl metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * @returns 行の名前。
 */
export function reviewWithMustLabel(): string {
  return `${REVIEW_FINDING_LABEL_TEXT.must} のあるレビューの割合`;
}

/** 閉じた PR のうち、閉じた理由をまだ選んでいないものの名前。選んだ理由の名前は `CLOSE_REASON_LABELS` にある。 */
export const CLOSE_REASON_UNSET_LABEL = "まだ選んでいない";

/**
 * 閉じた PR の、理由ごとの数の行の名前を作る。
 * `afkctl metrics` と画面の「統計」が、同じ名前で呼ぶ。
 *
 * @param reasonLabel 理由の表示名。選んだ理由は `CLOSE_REASON_LABELS`、選んでいないものは `CLOSE_REASON_UNSET_LABEL` にある。
 * @returns 行の名前。
 */
export function closeReasonRowLabel(reasonLabel: string): string {
  return `閉じた理由: ${reasonLabel}`;
}

/** 出せない数字の印。 */
export const METRIC_NONE_TEXT = "—";
