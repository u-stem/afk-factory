import { reviewWithMustTileLabel } from "@/client/features/stats/lib/review-labels";
import {
  averageText,
  ratioRowText,
  usdText,
} from "@/client/features/stats/lib/stat-format";
import type { Metrics } from "@/shared/api-types";
import {
  CHANGE_FLAG_GROUP_KEYS,
  CHANGE_FLAG_GROUP_LABELS,
  CHANGE_FLAG_KIND_LABELS,
  CHANGE_FLAG_KINDS,
  CHANGE_RISK_KEYS,
  CHANGE_RISK_LABELS,
  CHANGE_SIZE_KEYS,
  CHANGE_SIZE_LABELS,
  CHANGE_TABLE_TITLES,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  PRE_PR_RESULT_KEYS,
  PRE_PR_RESULT_LABELS,
} from "@/shared/metrics-text";

/**
 * 「記録なし」の行の意味を伝える、表の下の1文。
 *
 * 変更の要約を記録する前のものと、記録を読み戻せないものが入る(`docs/guide/metrics.md`)。
 */
export const UNRECORDED_NOTE = `「${CHANGE_SIZE_LABELS.unrecorded}」には、記録を始める前の変更などが入ります。`;

/** 「変更」のタブの表の列。 */
type ChangeTableColumn = {
  readonly id: string;
  readonly label: string;
  /**
   * 列の幅(rem)。名前と、いちばん長い値が、折り返さずに収まる幅にする。
   * 同じ種類の表(PR の2つの表)が、列の位置をそろえて並ぶように、列ごとに決める。
   */
  readonly width: number;
};

/** 「変更」のタブの表の値1つ。 */
type ChangeTableCell = {
  readonly id: string;
  readonly text: string;
};

/** 「変更」のタブの表の行。 */
type ChangeTableRow = {
  readonly id: string;
  readonly label: string;
  /** 変更の要約の記録がない行か。控えめに出す。 */
  readonly unrecorded: boolean;
  /** 列と同じ順の値。`id` は、その値の列の `id` である。 */
  readonly cells: readonly ChangeTableCell[];
};

/** 「変更」のタブの表1つ。 */
export type ChangeTable = {
  readonly id:
    | "pullRequestSize"
    | "pullRequestFlag"
    | "pullRequestRisk"
    | "reviewSize"
    | "prePrResult";
  readonly title: string;
  /** 行の名前の列の名前。画面には出さず、読み上げだけが読む。 */
  readonly rowHeader: string;
  /**
   * 行の名前の列の幅。狭い幅で、名前が折り返さずに収まる広さを選ぶ。
   * `long` は、「印: ファクトリー設定」や「MUST の指摘あり」のような、長い名前が入る表である。
   */
  readonly labelWidth: "short" | "long";
  readonly columns: readonly ChangeTableColumn[];
  readonly rows: readonly ChangeTableRow[];
};

type PullRequestGroup =
  Metrics["byChange"]["pullRequests"]["bySize"]["under_50"];
type ReviewGroup = Metrics["byChange"]["reviews"]["bySize"]["under_50"];

// 大きさの表の、行の名前の列の名前。
const SIZE_ROW_HEADER = "大きさ";

// 危険度の表の、行の名前の列の名前。
const RISK_ROW_HEADER = "危険度";

// 画面の表だけが使う、列の名前。`afkctl metrics` は、80桁に収めるため、これを縮めて呼ぶ。
// 割合の列は、名前に「割合」を付けない。値の形(「67%（8 / 12）」)が、割合だと言うため。
const PULL_REQUEST_COLUMNS: readonly ChangeTableColumn[] = [
  { id: "pullRequestCount", label: "PR", width: 4 },
  { id: "mergedCount", label: "マージ", width: 4 },
  { id: "mergedUntouched", label: METRIC_LABELS.mergedUntouched, width: 10 },
  { id: "revertedMerges", label: "revert", width: 10 },
  { id: "laterDefects", label: "後からの不具合", width: 10 },
];

const REVIEW_COLUMNS: readonly ChangeTableColumn[] = [
  { id: "count", label: "回数", width: 4 },
  { id: "costUsdPerReview", label: "1回あたりの費用", width: 8 },
  { id: "findingsPerReview", label: "1回あたりの指摘", width: 8 },
  { id: "withMust", label: reviewWithMustTileLabel(), width: 11 },
];

function pullRequestCells(group: PullRequestGroup): readonly ChangeTableCell[] {
  return [
    { id: "pullRequestCount", text: String(group.pullRequestCount) },
    { id: "mergedCount", text: String(group.mergedCount) },
    { id: "mergedUntouched", text: ratioRowText(group.mergedUntouched) },
    { id: "revertedMerges", text: ratioRowText(group.revertedMerges) },
    { id: "laterDefects", text: ratioRowText(group.laterDefects) },
  ];
}

// 1回あたりの指摘は、指摘について何か言えるレビューの数で割る。その数が 0 なら、出せない。
function reviewCells(group: ReviewGroup): readonly ChangeTableCell[] {
  return [
    { id: "count", text: String(group.count) },
    { id: "costUsdPerReview", text: usdText(group.costUsdPerReview) },
    {
      id: "findingsPerReview",
      text:
        group.findingReviewCount === 0
          ? METRIC_NONE_TEXT
          : averageText(group.findingTotal / group.findingReviewCount),
    },
    { id: "withMust", text: ratioRowText(group.withMust) },
  ];
}

function pullRequestSizeTable(
  bySize: Metrics["byChange"]["pullRequests"]["bySize"],
): ChangeTable {
  return {
    id: "pullRequestSize",
    title: CHANGE_TABLE_TITLES.pullRequestSize,
    rowHeader: SIZE_ROW_HEADER,
    labelWidth: "short",
    columns: PULL_REQUEST_COLUMNS,
    rows: CHANGE_SIZE_KEYS.map((key) => ({
      id: key,
      label: CHANGE_SIZE_LABELS[key],
      unrecorded: key === "unrecorded",
      cells: pullRequestCells(bySize[key]),
    })),
  };
}

// 印の有無の行の名前。「あり」と「なし」は、印の種類の行(「印: 依存」)と並べても、何の有無かが分かるよう「印」を前に付ける。
function flagGroupLabel(key: (typeof CHANGE_FLAG_GROUP_KEYS)[number]): string {
  const label = CHANGE_FLAG_GROUP_LABELS[key];
  return key === "unrecorded" ? label : `印${label}`;
}

// 印の種類の行は、字下げも小さな字もせず、名前に「印: 」を前に付けて、数えるものを言う。PR のない種類は、出さない。
function pullRequestFlagTable(
  pullRequests: Metrics["byChange"]["pullRequests"],
): ChangeTable {
  const kindRows = CHANGE_FLAG_KINDS.flatMap((kind) =>
    pullRequests.byFlagKind[kind].pullRequestCount === 0
      ? []
      : [
          {
            id: kind,
            label: `印: ${CHANGE_FLAG_KIND_LABELS[kind]}`,
            unrecorded: false,
            cells: pullRequestCells(pullRequests.byFlagKind[kind]),
          },
        ],
  );
  return {
    id: "pullRequestFlag",
    title: CHANGE_TABLE_TITLES.pullRequestFlag,
    rowHeader: "印",
    labelWidth: "long",
    columns: PULL_REQUEST_COLUMNS,
    rows: CHANGE_FLAG_GROUP_KEYS.flatMap((key) => [
      {
        id: key,
        label: flagGroupLabel(key),
        unrecorded: key === "unrecorded",
        cells: pullRequestCells(pullRequests.byFlag[key]),
      },
      // 種類の行は、「印あり」の直後に並べる。
      ...(key === "flagged" ? kindRows : []),
    ]),
  };
}

// 危険度の行は、大きさの行と同じく、PR がなくても4つとも残す。記録のない PR は、「記録なし」の行に入る。
function pullRequestRiskTable(
  byRisk: Metrics["byChange"]["pullRequests"]["byRisk"],
): ChangeTable {
  return {
    id: "pullRequestRisk",
    title: CHANGE_TABLE_TITLES.pullRequestRisk,
    rowHeader: RISK_ROW_HEADER,
    labelWidth: "short",
    columns: PULL_REQUEST_COLUMNS,
    rows: CHANGE_RISK_KEYS.map((key) => ({
      id: key,
      label: CHANGE_RISK_LABELS[key],
      unrecorded: key === "unrecorded",
      cells: pullRequestCells(byRisk[key]),
    })),
  };
}

function reviewSizeTable(
  bySize: Metrics["byChange"]["reviews"]["bySize"],
): ChangeTable {
  return {
    id: "reviewSize",
    title: CHANGE_TABLE_TITLES.reviewSize,
    rowHeader: SIZE_ROW_HEADER,
    labelWidth: "short",
    columns: REVIEW_COLUMNS,
    rows: CHANGE_SIZE_KEYS.map((key) => ({
      id: key,
      label: CHANGE_SIZE_LABELS[key],
      unrecorded: key === "unrecorded",
      cells: reviewCells(bySize[key]),
    })),
  };
}

// PR を、PR を作った実行の、PR 前のレビューの結果で分けた表。結果が3つの区分のどれかに必ず入るので、3つの行を残す。
// 「記録なし」の行はない。レビューの記録がない PR は、「レビューなし」の行に入る。
function prePrResultTable(
  byResult: Metrics["prePrReviews"]["byResult"],
): ChangeTable {
  return {
    id: "prePrResult",
    title: CHANGE_TABLE_TITLES.prePrResult,
    rowHeader: "PR 前のレビューの結果",
    labelWidth: "long",
    columns: PULL_REQUEST_COLUMNS,
    rows: PRE_PR_RESULT_KEYS.map((key) => ({
      id: key,
      label: PRE_PR_RESULT_LABELS[key],
      unrecorded: false,
      cells: pullRequestCells(byResult[key]),
    })),
  };
}

/**
 * 「変更」のタブの表を、並びの順に作る。PR を変更の大きさで分けた表、PR を印で分けた表、PR を危険度で分けた表、レビューを変更の大きさで分けた表、PR を PR 前のレビューの結果で分けた表である。
 *
 * 数字の意味と数え方は `docs/guide/metrics.md` の「変更の大きさと印ごとの数字」と「PR 前のレビュー」にある。
 * 割合は、画面のほかの明細の行と同じ書き方にする(`ratioRowText`)。`afkctl metrics` の表は、「分子 / 分母」と書く。
 * 大きさと危険度の行は、PR もレビューもなくても、すべて残す。印の種類の行は、PR のない種類を省く。
 *
 * @param metrics 期間の数字。
 * @returns 5つの表。
 */
export function changeTables(metrics: Metrics): readonly ChangeTable[] {
  const { pullRequests, reviews } = metrics.byChange;
  return [
    pullRequestSizeTable(pullRequests.bySize),
    pullRequestFlagTable(pullRequests),
    pullRequestRiskTable(pullRequests.byRisk),
    reviewSizeTable(reviews.bySize),
    prePrResultTable(metrics.prePrReviews.byResult),
  ];
}
