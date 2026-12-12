import type { ReviewFinding, ReviewReport } from "@/shared/api-types";

/** レビュー報告の指摘の重さの表示名。画面と `afkctl show` が、同じ言葉を使う。 */
export const REVIEW_SEVERITY_LABELS = {
  critical: "重大",
  major: "重要",
  minor: "軽微",
} as const satisfies Record<ReviewFinding["severity"], string>;

/** レビューの項目の、結果のタブの名前。 */
export const REVIEW_RESULT_LABEL = "レビュー結果";

/** レビューの結果が、保存されているのに読み戻せなかったときの文。 */
export const REVIEW_UNREADABLE_TEXT = "レビュー結果を読み込めませんでした。";

/** レビューの結果が、まだないときの文。 */
export const REVIEW_EMPTY_TEXT = "レビュー結果はまだありません。";

/** 指摘が1件もないときの文。 */
export const NO_FINDINGS_TEXT = "指摘はありません。";

/**
 * コードを動かして確かめたかを、1文で言う。
 *
 * ファクトリーが決めた事実だけを言う。動かさなかった理由は、エージェントが書いた文を含むので、ここには入れない。
 * 理由は、`reviewStopReasonLabel` の名前を付けて、引用として別に出す。
 *
 * @param report レビュー報告の、方式と、動かしたか。
 */
export function reviewModeText(
  report: Pick<ReviewReport, "mode" | "executed">,
): string {
  if (report.executed) return "コードを動かして確かめました。";
  if (report.mode === "read_only") {
    return "コードは動かしていません。この PR は、読むだけにしています。";
  }
  return "コードは動かしていません。";
}

/**
 * 動かさなかった理由(`stopReason`)の名前。
 *
 * 理由は、エージェントが書いた文を含む。ファクトリーが決めた事実とは分けて、引用として出す。
 * 動かし始めた後に止めたときは、「止めた理由」にする。
 *
 * @param report レビュー報告の、動かしたか。
 */
export function reviewStopReasonLabel(
  report: Pick<ReviewReport, "executed">,
): string {
  return report.executed ? "止めた理由" : "理由";
}

/** 特定のファイルに結ばない指摘(`path` が null)の、場所の代わりに出す言葉。GitHub に書くレビューの本文も、同じ言葉を書く。 */
export const REVIEW_PR_LEVEL_TEXT = "PR 全体";

/**
 * 指摘の場所を、`path:line` の形で書く。行がなければ、パスだけである。パスがなければ(PR 全体への指摘)、`REVIEW_PR_LEVEL_TEXT` である。
 *
 * @param finding 指摘の、パスと行。
 */
export function findingLocationText(
  finding: Pick<ReviewFinding, "path" | "line">,
): string {
  if (finding.path === null) return REVIEW_PR_LEVEL_TEXT;
  return finding.line === null
    ? finding.path
    : `${finding.path}:${finding.line}`;
}

/**
 * コミットの ID を、見分けられる長さに縮める。
 *
 * @param sha コミットの ID(40桁)。
 */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}
