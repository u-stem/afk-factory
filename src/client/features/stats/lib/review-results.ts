import {
  type CompareColumn,
  type CompareTable,
  countCell,
  ratioCell,
} from "@/client/features/stats/lib/compare-table";
import {
  REVIEW_TILE_LABELS,
  reviewFindingRowLabel,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
import {
  ratioBar,
  ratioRowText,
} from "@/client/features/stats/lib/stat-format";
import type { DetailRow } from "@/client/features/stats/lib/stats-view";
import type { AuditProposals, Metrics } from "@/shared/api-types";
import {
  AUDIT_OFF_TEXT,
  NO_AUDITS_IN_PERIOD_TEXT,
} from "@/shared/audit-proposal-text";
import {
  FINDING_OUTCOME_LABELS,
  FINDING_OUTCOMES,
} from "@/shared/finding-fix-text";
import { REVIEW_METRIC_LABELS } from "@/shared/metrics-text";
import {
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
} from "@/shared/review-report-text";

const PRE_PR: CompareColumn = { id: "prePr", label: "PR 前" };
const POST_PR: CompareColumn = { id: "postPr", label: "PR 後" };

/**
 * レビューが見つけたものを、PR 前と PR 後で見比べる表を作る。
 *
 * 2つの割合の分母は、指摘を数えたレビューで、レビューの回数より小さいことがある(`docs/reference/metrics.md` の「レビュー」)。
 * レビューがなくても、行はすべて残す。
 *
 * @param metrics 期間の数字。
 * @returns 表。
 */
export function reviewResultsTable({
  prePrReviews,
  reviews,
}: Metrics): CompareTable {
  return {
    title: "レビューが見つけたもの",
    rowHeader: "数字",
    columns: [PRE_PR, POST_PR],
    rows: [
      {
        id: "count",
        label: REVIEW_METRIC_LABELS.count,
        cells: [
          countCell(PRE_PR.id, prePrReviews.outcomeCounts.reviewed),
          countCell(POST_PR.id, reviews.count),
        ],
      },
      {
        id: "withMust",
        label: reviewWithMustTileLabel(),
        cells: [
          ratioCell(PRE_PR.id, prePrReviews.withMust),
          ratioCell(POST_PR.id, reviews.withMust),
        ],
      },
      {
        id: "withoutFindings",
        label: REVIEW_TILE_LABELS.withoutFindings,
        cells: [
          ratioCell(PRE_PR.id, prePrReviews.withoutFindings),
          ratioCell(POST_PR.id, reviews.withoutFindings),
        ],
      },
      ...REVIEW_FINDING_LABELS.map((label) => ({
        id: `finding.${label}`,
        label: reviewFindingRowLabel(label),
        cells: [
          countCell(PRE_PR.id, prePrReviews.findingCounts[label]),
          countCell(POST_PR.id, reviews.findingCounts[label]),
        ],
      })),
    ],
  };
}

function ratioRow(
  id: string,
  label: string,
  ratio: { readonly numerator: number; readonly denominator: number },
): DetailRow {
  return { id, label, value: ratioRowText(ratio), bar: ratioBar(ratio) };
}

/** 数えたものがあるときだけ、行を出す結果。どちらも、まだ終わっていない指摘である。 */
const UNFINISHED_OUTCOMES: readonly string[] = ["failed", "fixing"];

/**
 * 元のタスクに渡した指摘の、その後の行を作る。
 *
 * 修正済みは、渡した指摘に対する割合にし、ほかは件数だけを書く。
 * 修正に失敗したものと修正中のものは、あるときだけ出す。
 * 状態なしの指摘は出さない。渡した指摘の数との差で分かる。
 *
 * @param reviews 期間のレビューの数字。
 * @returns 行。
 */
export function findingFollowUpRows({
  findingOutcomes: { handedOffCount, counts },
}: Metrics["reviews"]): readonly DetailRow[] {
  return FINDING_OUTCOMES.flatMap((outcome) => {
    const count = counts[outcome];
    if (outcome === "undetermined") return [];
    if (UNFINISHED_OUTCOMES.includes(outcome) && count === 0) return [];
    const id = `findingOutcome.${outcome}`;
    const label = FINDING_OUTCOME_LABELS[outcome];
    return outcome === "fixed"
      ? [ratioRow(id, label, { numerator: count, denominator: handedOffCount })]
      : [{ id, label, value: `${count}件` }];
  });
}

/**
 * レビューとマージが見逃したものの行を作る。
 *
 * - PR 前のレビュー: PR 前と PR 後の両方をレビューした PR のうち、PR 後のレビューだけが MUST を挙げたもの
 * - 監査: 期間に足した監査のうち、指摘のあったもの
 *
 * @param metrics 期間の数字。
 * @param audits 期間の監査の数。
 * @returns 行。
 */
export function missedRows(
  { prePrReviews: { agreement } }: Metrics,
  audits: AuditProposals["audits"],
): readonly DetailRow[] {
  return [
    ratioRow(
      "postOnlyMust",
      `PR 前のレビューが見逃した ${REVIEW_FINDING_LABEL_TEXT.must}`,
      { numerator: agreement.postOnlyMust, denominator: agreement.pairCount },
    ),
    ratioRow("auditsFound", "マージ後の監査で指摘あり", {
      numerator: audits.found,
      denominator: audits.total,
    }),
  ];
}

/**
 * 期間に監査がないときに、見逃しの行の下に出す文を決める。
 *
 * 期間に監査が1件でもあれば、数が答えなので、文は出さない。
 * 監査が切で、期間に監査もなければ、切であることを伝える。切る前の監査が期間にあれば、切とは言わない。
 *
 * @param input `enabled` は、設定の「マージした PR の監査」が入か。`auditTotal` は、期間に足した監査の数。
 * @returns 文。出さないときは undefined。
 */
export function auditsEmptyText(input: {
  readonly enabled: boolean;
  readonly auditTotal: number;
}): string | undefined {
  if (input.auditTotal > 0) return undefined;
  return input.enabled ? NO_AUDITS_IN_PERIOD_TEXT : AUDIT_OFF_TEXT;
}
