import {
  type CompareCell,
  type CompareColumn,
  type CompareRow,
  type CompareTable,
  countCell,
  ratioCell,
} from "@/client/features/stats/lib/compare-table";
import { reviewWithMustTileLabel } from "@/client/features/stats/lib/review-labels";
import { STAT_LABELS } from "@/client/features/stats/lib/stat-labels";
import type { Metrics } from "@/shared/api-types";
import { CAUTION_LABEL } from "@/shared/caution-text";
import {
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  METRIC_LABELS,
  PRE_PR_RESULT_KEYS,
  PRE_PR_RESULT_LABELS,
} from "@/shared/metrics-text";

const CHANGE_SPLITS = ["size", "caution", "prePrReview"] as const;

/** 変更の分け方。変更の大きさ、注意が必要な変更か、PR 前のレビューの結果で分ける。 */
export type ChangeSplit = (typeof CHANGE_SPLITS)[number];

const CHANGE_SPLIT_LABELS = {
  size: "変更の大きさ",
  caution: CAUTION_LABEL,
  prePrReview: "PR 前のレビュー",
} as const satisfies Record<ChangeSplit, string>;

/** 分け方の選択肢。並びの先頭が、選んでいないときの分け方になる。 */
export const CHANGE_SPLIT_OPTIONS: readonly {
  readonly value: ChangeSplit;
  readonly label: string;
}[] = CHANGE_SPLITS.map((value) => ({
  value,
  label: CHANGE_SPLIT_LABELS[value],
}));

/**
 * 選択肢の値の変わりを、分け方の変わりとして渡す関数を作る。
 *
 * @param onSelect 分け方が選ばれたときに呼ぶ関数。
 * @returns 選択肢の値(文字)を受け取る関数。知らない値は、何もしない。
 */
export function changeSplitHandler(
  onSelect: (split: ChangeSplit) => void,
): (value: string) => void {
  return (value) => {
    const split = CHANGE_SPLITS.find((one) => one === value);
    if (split !== undefined) onSelect(split);
  };
}

type Changes = Metrics["byChange"];
type PullRequestGroup = Changes["pullRequests"]["bySize"]["under_50"];

const MERGED: CompareColumn = {
  id: "mergedCount",
  label: STAT_LABELS.mergedCount,
};
const LATER_DEFECTS: CompareColumn = {
  id: "laterDefects",
  label: STAT_LABELS.laterDefects,
};
const WITH_MUST: CompareColumn = {
  id: "withMust",
  label: reviewWithMustTileLabel(),
};
const MERGED_UNTOUCHED: CompareColumn = {
  id: "mergedUntouched",
  label: METRIC_LABELS.mergedUntouched,
};

const PULL_REQUEST_COLUMNS = [MERGED, LATER_DEFECTS, MERGED_UNTOUCHED];

/** 分け方1つの、列と行と、行に入れられなかったマージの数。 */
type SplitTable = {
  readonly columns: readonly CompareColumn[];
  readonly rows: readonly CompareRow[];
  readonly unrecordedCount: number;
};

function pullRequestCells(group: PullRequestGroup): readonly CompareCell[] {
  return [
    countCell(MERGED.id, group.mergedCount),
    ratioCell(LATER_DEFECTS.id, group.laterDefects),
    ratioCell(MERGED_UNTOUCHED.id, group.mergedUntouched),
  ];
}

// サーバーがレビューを分けるのは、変更の大きさだけなので、レビューの列を持つのは、この表だけである。
function sizeTable({ pullRequests, reviews }: Changes): SplitTable {
  return {
    unrecordedCount: pullRequests.bySize.unrecorded.mergedCount,
    columns: [MERGED, LATER_DEFECTS, WITH_MUST, MERGED_UNTOUCHED],
    rows: CHANGE_SIZE_KEYS.flatMap((key) => {
      if (key === "unrecorded") return [];
      const group = pullRequests.bySize[key];
      return [
        {
          id: key,
          label: CHANGE_SIZE_LABELS[key],
          cells: [
            countCell(MERGED.id, group.mergedCount),
            ratioCell(LATER_DEFECTS.id, group.laterDefects),
            ratioCell(WITH_MUST.id, reviews.bySize[key].withMust),
            ratioCell(MERGED_UNTOUCHED.id, group.mergedUntouched),
          ],
        },
      ];
    }),
  };
}

// 「あり」と「なし」を先に並べて比べられるようにし、その後に、PR のある種類を、マージの多い順に並べる。
function cautionTable({
  byFlag,
  byFlagKind,
}: Changes["pullRequests"]): SplitTable {
  const kinds = CHANGE_FLAG_KINDS.filter(
    (kind) => byFlagKind[kind].pullRequestCount > 0,
  )
    .toSorted((a, b) => byFlagKind[b].mergedCount - byFlagKind[a].mergedCount)
    .map((kind) => ({
      id: kind,
      label: CHANGE_FLAG_KIND_LABELS[kind],
      cells: pullRequestCells(byFlagKind[kind]),
    }));
  return {
    unrecordedCount: byFlag.unrecorded.mergedCount,
    columns: PULL_REQUEST_COLUMNS,
    rows: [
      {
        id: "flagged",
        label: CHANGE_FLAG_GROUP_LABELS.flagged,
        cells: pullRequestCells(byFlag.flagged),
      },
      {
        id: "unflagged",
        label: CHANGE_FLAG_GROUP_LABELS.unflagged,
        cells: pullRequestCells(byFlag.unflagged),
      },
      ...kinds,
    ],
  };
}

// 記録のないマージも「レビューなし」に入るので、表から漏れるものはない。
function prePrReviewTable(
  byResult: Metrics["prePrReviews"]["byResult"],
): SplitTable {
  return {
    unrecordedCount: 0,
    columns: PULL_REQUEST_COLUMNS,
    rows: PRE_PR_RESULT_KEYS.map((key) => ({
      id: key,
      label: PRE_PR_RESULT_LABELS[key],
      cells: pullRequestCells(byResult[key]),
    })),
  };
}

function splitTable(metrics: Metrics, split: ChangeSplit): SplitTable {
  switch (split) {
    case "size":
      return sizeTable(metrics.byChange);
    case "caution":
      return cautionTable(metrics.byChange.pullRequests);
    case "prePrReview":
      return prePrReviewTable(metrics.prePrReviews.byResult);
  }
}

/**
 * どんな変更で問題が出たかを見比べる表を、選んだ分け方で作る。
 *
 * 数字の意味と数え方は `docs/reference/metrics.md` の「変更の大きさと、注意が必要な変更ごとの数字」と「PR 前のレビュー」にある。
 * 決まった区分の行は、数えたものがなくても残す。
 *
 * @param metrics 期間の数字。
 * @param split 選んだ分け方。
 * @returns 表と、表に入れていない PR の数を伝える文(なければ undefined)。
 */
export function changeBreakdown(
  metrics: Metrics,
  split: ChangeSplit,
): { readonly table: CompareTable; readonly note: string | undefined } {
  const { columns, rows, unrecordedCount } = splitTable(metrics, split);
  return {
    table: {
      title: "どんな変更で問題が出たか",
      rowHeader: CHANGE_SPLIT_LABELS[split],
      columns,
      rows,
    },
    // 変更の要約の記録がないマージは、どの区分か分からないので、行にしない。マージした PR の数と、表の合計が合わない訳を伝える。
    note:
      unrecordedCount === 0
        ? undefined
        : `変更の記録がない PR ${unrecordedCount}件は、この表に含みません。`,
  };
}
