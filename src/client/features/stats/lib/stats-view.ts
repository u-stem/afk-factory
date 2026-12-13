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
import { CLOSE_REASON_UNSET_LABEL, METRIC_LABELS } from "@/shared/metrics-text";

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
  /** 内訳の行か。上の行の下に、字下げして出す。 */
  readonly nested: boolean;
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
  return { id, label, value, nested: false };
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
      label: reason.label,
      value: String(reason.count),
      nested: true,
    }));
}

/**
 * 明細の、3つのまとまりを作る。上の4つの数字に出さない数字が並ぶ。
 *
 * 閉じた理由の内訳は、閉じた PR があるときだけ、数が 0 でない理由の分を、閉じた件数の下に並べる。
 *
 * @param metrics 期間の数字。
 * @returns 「PR」「マージの後」「流れ」のまとまり。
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
  ];
}
