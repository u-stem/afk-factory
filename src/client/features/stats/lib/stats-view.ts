import {
  REVIEW_ROW_LABELS,
  reviewFindingRowLabel,
} from "@/client/features/stats/lib/review-labels";
import {
  averageText,
  durationParts,
  durationText,
  NO_VALUE,
  ratioRowText,
  ratioTile,
  type StatValue,
  usdText,
} from "@/client/features/stats/lib/stat-format";
import type { Metrics } from "@/shared/api-types";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import {
  CLOSE_REASON_UNSET_LABEL,
  closeReasonRowLabel,
  METRIC_LABELS,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
} from "@/shared/metrics-text";
import { REVIEW_FINDING_LABELS } from "@/shared/review-report-text";

/** 画面の上に大きく並べる数字1つ。 */
export type StatTile = {
  readonly id: string;
  readonly label: string;
  readonly value: StatValue;
  /** 値の下の小さな行。なければ undefined。 */
  readonly detail: string | undefined;
};

/** 明細の1行。 */
type DetailRow = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
};

/** 明細の、同じ種類の数字のまとまり。 */
export type DetailGroup = {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly DetailRow[];
};

/**
 * 画面の上に大きく並べる4つの数字を、並びの順に作る。
 *
 * 数字の意味と数え方は `docs/guide/metrics.md` にある。割合の見せ方は `ratioTile` が決める。
 *
 * @param metrics 期間の数字。
 * @returns 4つの数字。
 */
export function statTiles(metrics: Metrics): readonly StatTile[] {
  const cost = metrics.costUsdPerMerge;
  return [
    {
      id: "mergedUntouched",
      label: METRIC_LABELS.mergedUntouched,
      // 分母は、人のコミットを数えられたマージと、閉じた PR である。数えられなかったマージを含まないので、「終わった PR」とは書かない。
      ...ratioTile(metrics.mergedUntouched, "PR"),
    },
    {
      id: "stoppedRuns",
      label: METRIC_LABELS.stoppedRuns,
      ...ratioTile(metrics.stoppedRuns, "実行"),
    },
    {
      id: "medianMsInReview",
      label: METRIC_LABELS.medianMsInReview,
      value: durationParts(metrics.medianMsInReview),
      detail: undefined,
    },
    {
      id: "costUsdPerMerge",
      label: METRIC_LABELS.costUsdPerMerge,
      value:
        cost === null ? NO_VALUE : [{ text: usdText(cost), kind: "amount" }],
      // 値が「—」の数字には、小さな行を付けない。
      detail: cost === null ? undefined : `マージ ${metrics.mergedCount} 件`,
    },
  ];
}

function row(id: string, label: string, value: string): DetailRow {
  return { id, label, value };
}

// 閉じた PR の、理由ごとの数の行。数が 0 の理由は出さない。
function closeReasonRows(metrics: Metrics): DetailRow[] {
  const counts = metrics.closeReasonCounts;
  const named = CLOSE_REASONS.map((reason) => ({
    id: `closeReason.${reason}`,
    label: CLOSE_REASON_LABELS[reason],
    count: counts[reason],
  }));
  return [
    ...named,
    {
      id: "closeReason.unset",
      label: CLOSE_REASON_UNSET_LABEL,
      count: counts.unset,
    },
  ]
    .filter((reason) => reason.count > 0)
    .map((reason) => ({
      id: reason.id,
      label: closeReasonRowLabel(reason.label),
      value: String(reason.count),
    }));
}

// レビューの回数、費用、時間の行。レビューがなくても、行は残す。
function reviewRows(reviews: Metrics["reviews"]): DetailRow[] {
  return [
    row("review.count", REVIEW_METRIC_LABELS.count, String(reviews.count)),
    row(
      "review.executedCount",
      REVIEW_ROW_LABELS.executedCount,
      String(reviews.executedCount),
    ),
    row(
      "review.readOnlyCount",
      REVIEW_ROW_LABELS.readOnlyCount,
      String(reviews.readOnlyCount),
    ),
    row(
      "review.costUsdPerReview",
      REVIEW_METRIC_LABELS.costUsdPerReview,
      usdText(reviews.costUsdPerReview),
    ),
    row(
      "review.costUsdPerExecutedReview",
      REVIEW_ROW_LABELS.costUsdPerExecutedReview,
      usdText(reviews.costUsdPerExecutedReview),
    ),
    row(
      "review.costUsdPerReadOnlyReview",
      REVIEW_ROW_LABELS.costUsdPerReadOnlyReview,
      usdText(reviews.costUsdPerReadOnlyReview),
    ),
    row(
      "review.activeMsPerReview",
      REVIEW_METRIC_LABELS.activeMsPerReview,
      durationText(reviews.activeMsPerReview),
    ),
  ];
}

// 指摘の件数と割合の行。印ごとの行は、0 件でも4つとも出し、まとまりの高さを一定にする。
// 先頭の「指摘を数えたレビュー」は、2つの割合の分母である。報告が指摘を語れないレビューを除くので、レビューの回数より小さいことがある。
function findingRows(reviews: Metrics["reviews"]): DetailRow[] {
  return [
    row(
      "finding.base",
      REVIEW_ROW_LABELS.findingBase,
      String(reviews.withoutFindings.denominator),
    ),
    row(
      "finding.total",
      REVIEW_METRIC_LABELS.findingTotal,
      String(reviews.findingTotal),
    ),
    ...REVIEW_FINDING_LABELS.map((label) =>
      row(
        `finding.${label}`,
        reviewFindingRowLabel(label),
        String(reviews.findingCounts[label]),
      ),
    ),
    row(
      "finding.withoutFindings",
      REVIEW_METRIC_LABELS.withoutFindings,
      ratioRowText(reviews.withoutFindings),
    ),
    row(
      "finding.withMust",
      reviewWithMustLabel(),
      ratioRowText(reviews.withMust),
    ),
  ];
}

/**
 * 明細の、5つのまとまりを作る。上の4つの数字に出さない数字が並ぶ。
 *
 * 閉じた理由ごとの行は、閉じた PR があるときだけ、数が 0 でない理由の分を、閉じた件数の直後に並べる。
 * レビューの2つのまとまりは、レビューがなくても、行をすべて残す。
 *
 * @param metrics 期間の数字。
 * @returns 「PR」「マージの後」「流れ」「レビュー」「指摘」のまとまり。
 */
export function detailGroups(metrics: Metrics): readonly DetailGroup[] {
  return [
    {
      id: "pullRequests",
      title: "PR",
      rows: [
        row(
          "pullRequestCount",
          METRIC_LABELS.pullRequestCount,
          String(metrics.pullRequestCount),
        ),
        row(
          "mergedCount",
          METRIC_LABELS.mergedCount,
          String(metrics.mergedCount),
        ),
        row(
          "mergedWithoutHumanCommits",
          METRIC_LABELS.mergedWithoutHumanCommits,
          ratioRowText(metrics.mergedWithoutHumanCommits),
        ),
        row(
          "closedCount",
          METRIC_LABELS.closedCount,
          String(metrics.closedCount),
        ),
        ...(metrics.closedCount > 0 ? closeReasonRows(metrics) : []),
      ],
    },
    {
      id: "afterMerge",
      title: "マージの後",
      rows: [
        row(
          "revertedMerges",
          METRIC_LABELS.revertedMerges,
          ratioRowText(metrics.revertedMerges),
        ),
        row(
          "postMergeCiFailures",
          METRIC_LABELS.postMergeCiFailures,
          ratioRowText(metrics.postMergeCiFailures),
        ),
        row(
          "laterDefects",
          METRIC_LABELS.laterDefects,
          ratioRowText(metrics.laterDefects),
        ),
      ],
    },
    {
      id: "flow",
      title: "流れ",
      rows: [
        row(
          "medianMsToPullRequest",
          METRIC_LABELS.medianMsToPullRequest,
          durationText(metrics.medianMsToPullRequest),
        ),
        row(
          "averageFixCount",
          METRIC_LABELS.averageFixCount,
          averageText(metrics.averageFixCount),
        ),
        row("retryCount", METRIC_LABELS.retryCount, String(metrics.retryCount)),
        row(
          "activeMsPerMerge",
          METRIC_LABELS.activeMsPerMerge,
          durationText(metrics.activeMsPerMerge),
        ),
      ],
    },
    { id: "reviews", title: "レビュー", rows: reviewRows(metrics.reviews) },
    { id: "findings", title: "指摘", rows: findingRows(metrics.reviews) },
  ];
}
