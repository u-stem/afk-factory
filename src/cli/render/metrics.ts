import type { RenderEnv } from "@/cli/context";
import { displayWidth } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import {
  FINDING_OUTCOME_LABELS,
  FINDING_OUTCOMES,
} from "@/shared/finding-fix-text";
import {
  CLOSE_REASON_UNSET_LABEL,
  closeReasonRowLabel,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  REVIEW_METRIC_LABELS,
  reviewWithMustLabel,
} from "@/shared/metrics-text";
import {
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
} from "@/shared/review-report-text";

// 出せない数字の印。
const NONE = METRIC_NONE_TEXT;

// 見出しと値の間の、最も短い空白の数。
const GAP = 2;

// 内訳の見出しの字下げ。
const INDENT = "  ";

type Row = {
  readonly label: string;
  readonly value: string;
  /** 内訳の行か。見出しを薄くせず、字下げする。 */
  readonly part: boolean;
};

function row(label: string, value: string): Row {
  return { label, value, part: false };
}

function part(label: string, value: string): Row {
  return { label: `${INDENT}${label}`, value, part: true };
}

function ratioText({ numerator, denominator }: Metrics["stoppedRuns"]): string {
  return denominator === 0
    ? NONE
    : `${Math.round((numerator / denominator) * 100)}%（${numerator} / ${denominator}）`;
}

function usdText(usd: number | null): string {
  return usd === null ? NONE : `$${usd.toFixed(2)}`;
}

function minutesText(ms: number | null): string {
  return ms === null ? NONE : `${Math.round(ms / 60_000)} 分`;
}

function periodText(period: {
  readonly since: string | undefined;
  readonly until: string | undefined;
}): string {
  if (period.since === undefined && period.until === undefined) return "すべて";
  return `${period.since ?? "最初"} 〜 ${period.until ?? "今"}（JST）`;
}

// レビューの数字の行。指摘の印の見出しは、画面と `afkctl show` と同じ表示名を使う(`REVIEW_FINDING_LABEL_TEXT`)。
function reviewRows(reviews: Metrics["reviews"]): Row[] {
  return [
    row(REVIEW_METRIC_LABELS.count, String(reviews.count)),
    part("コードを動かした", String(reviews.executedCount)),
    part("読むだけ", String(reviews.readOnlyCount)),
    row(
      REVIEW_METRIC_LABELS.costUsdPerReview,
      usdText(reviews.costUsdPerReview),
    ),
    part("コードを動かした", usdText(reviews.costUsdPerExecutedReview)),
    part("読むだけ", usdText(reviews.costUsdPerReadOnlyReview)),
    row(
      REVIEW_METRIC_LABELS.activeMsPerReview,
      minutesText(reviews.activeMsPerReview),
    ),
    row(REVIEW_METRIC_LABELS.findingTotal, String(reviews.findingTotal)),
    ...REVIEW_FINDING_LABELS.map((label) =>
      part(
        REVIEW_FINDING_LABEL_TEXT[label],
        String(reviews.findingCounts[label]),
      ),
    ),
    row(
      REVIEW_METRIC_LABELS.withoutFindings,
      ratioText(reviews.withoutFindings),
    ),
    row(reviewWithMustLabel(), ratioText(reviews.withMust)),
    row(
      REVIEW_METRIC_LABELS.findingHandedOffCount,
      String(reviews.findingOutcomes.handedOffCount),
    ),
  ];
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// 元の項目に渡した指摘の、印ごとの、結果ごとの件数の表。最後の行と最後の列は、合計である。
// 結果の見出しは、画面の指摘の横の印と同じ名前を使う(`FINDING_OUTCOME_LABELS`)。
function findingOutcomeTable(
  outcomes: Metrics["reviews"]["findingOutcomes"],
  env: RenderEnv,
): string[] {
  const header = [
    "指摘の印",
    ...FINDING_OUTCOMES.map((outcome) => FINDING_OUTCOME_LABELS[outcome]),
    "計",
  ];
  const byLabel = REVIEW_FINDING_LABELS.map((label) => {
    const counts = FINDING_OUTCOMES.map(
      (outcome) => outcomes.countsByLabel[label][outcome],
    );
    return [REVIEW_FINDING_LABEL_TEXT[label], ...counts, sum(counts)];
  });
  const totals = [
    "計",
    ...FINDING_OUTCOMES.map((outcome) => outcomes.counts[outcome]),
    outcomes.handedOffCount,
  ];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...[...byLabel, totals].map((cells) => ({
        cells: cells.map((cell) => ({ text: String(cell) })),
      })),
    ],
    {
      align: header.map((_, column) => (column === 0 ? "left" : "right")),
      flex: 0,
      indent: "",
      // 幅は、日本語の見出しを含めても、80桁に収まる。端末に合わせて切らない。
      width: undefined,
    },
  );
}

/**
 * 期間の数字を、見出しと値の2列の表にする。
 *
 * 見出しの幅は、全角の字を2として数え、値の始まりをそろえる。
 * 出せない数字は「—」にする。
 * 表の下に、元の項目に渡した指摘の結果を、印ごとの表にして続ける。表の前は空行である。
 * 確かめのための数(`humanCommitTotal`、`humanChangeRequestTotal`、`findingRevisionTotal`、`humanInputTotal`、`uncountedMergeCount`)は出さない。`--json` が返す。
 *
 * @param metrics 期間の数字。
 * @param period 指定された日付。1行目に出す。サーバーが、暦にある日付と確かめたものだけが入る。
 * @param env 端末の状態。
 * @returns 出力する行。
 */
export function renderMetrics(
  metrics: Metrics,
  period: {
    readonly since: string | undefined;
    readonly until: string | undefined;
  },
  env: RenderEnv,
): string[] {
  const rows: Row[] = [
    row("期間", periodText(period)),
    row(METRIC_LABELS.pullRequestCount, String(metrics.pullRequestCount)),
    part(METRIC_LABELS.mergedCount, String(metrics.mergedCount)),
    part(METRIC_LABELS.closedCount, String(metrics.closedCount)),
    // `unset` は人が選んだ理由ではなく、`CLOSE_REASONS` にないので、並びの後に別の行として足す。
    ...CLOSE_REASONS.map((reason) =>
      part(
        closeReasonRowLabel(CLOSE_REASON_LABELS[reason]),
        String(metrics.closeReasonCounts[reason]),
      ),
    ),
    part(
      closeReasonRowLabel(CLOSE_REASON_UNSET_LABEL),
      String(metrics.closeReasonCounts.unset),
    ),
    // 主な指標。人がコミットも修正依頼も足さずにマージした割合を、人のコミットだけで数える割合の上に置く。
    row(METRIC_LABELS.mergedUntouched, ratioText(metrics.mergedUntouched)),
    row(
      METRIC_LABELS.mergedWithoutHumanCommits,
      ratioText(metrics.mergedWithoutHumanCommits),
    ),
    row(METRIC_LABELS.revertedMerges, ratioText(metrics.revertedMerges)),
    row(
      METRIC_LABELS.postMergeCiFailures,
      ratioText(metrics.postMergeCiFailures),
    ),
    row(METRIC_LABELS.laterDefects, ratioText(metrics.laterDefects)),
    row(
      METRIC_LABELS.averageFixCount,
      metrics.averageFixCount === null
        ? NONE
        : metrics.averageFixCount.toFixed(1),
    ),
    row(METRIC_LABELS.stoppedRuns, ratioText(metrics.stoppedRuns)),
    row(METRIC_LABELS.retryCount, String(metrics.retryCount)),
    row(
      METRIC_LABELS.medianMsToPullRequest,
      minutesText(metrics.medianMsToPullRequest),
    ),
    row(METRIC_LABELS.medianMsInReview, minutesText(metrics.medianMsInReview)),
    row(METRIC_LABELS.costUsdPerMerge, usdText(metrics.costUsdPerMerge)),
    row(METRIC_LABELS.activeMsPerMerge, minutesText(metrics.activeMsPerMerge)),
    ...reviewRows(metrics.reviews),
  ];
  const width = Math.max(...rows.map((line) => displayWidth(line.label)));
  return [
    ...rows.map((line) => {
      const pad = " ".repeat(width - displayWidth(line.label) + GAP);
      const label = line.part ? line.label : env.style.dim(line.label);
      return `${label}${pad}${line.value}`;
    }),
    "",
    ...findingOutcomeTable(metrics.reviews.findingOutcomes, env),
  ];
}

// 割合の分子と分母を、そのまま書く。分母が 0 でも「0 / 0」と書き、その区切りに数える対象がなかったことを見せる。
function fractionText({
  numerator,
  denominator,
}: Metrics["stoppedRuns"]): string {
  return `${numerator} / ${denominator}`;
}

/**
 * 区切った期間の数字を、区切りごとの1行の表にする。
 *
 * 行は古い順に並べる。数字は、期間の数字(`renderMetrics`)と同じ意味で、同じ見出しを使う。
 * 割合は「分子 / 分母」と書く。出せない費用は「—」にする。
 * 見出しは縮めてあり、期間は切らない。端末の幅が足りなければ、折り返しを端末に任せる。
 *
 * @param series 区切った期間の数字。
 * @param env 端末の状態。
 * @returns 出力する行。1行目は見出し。
 */
export function renderMetricsSeries(
  series: MetricsSeries,
  env: RenderEnv,
): string[] {
  // 見出しは、80桁の端末に収まるよう、期間の数字(`renderMetrics`)の見出しを縮めたものにする。対応は docs/guide/metrics.md の「区切りごとの数字」にある。
  const header = [
    "期間",
    "PR",
    "マージ",
    "人の手を入れずに",
    "止まった",
    "費用",
  ];
  return formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...series.buckets.map((bucket) => ({
        cells: [
          {
            // 1日の区切りは、始まりの日だけで足りる。
            text:
              series.by === "day"
                ? bucket.since
                : `${bucket.since} 〜 ${bucket.until}`,
          },
          { text: String(bucket.metrics.pullRequestCount) },
          { text: String(bucket.metrics.mergedCount) },
          { text: fractionText(bucket.metrics.mergedUntouched) },
          { text: fractionText(bucket.metrics.stoppedRuns) },
          { text: usdText(bucket.metrics.costUsdPerMerge) },
        ],
      })),
    ],
    {
      align: ["left", "right", "right", "right", "right", "right"],
      flex: 0,
      indent: "",
      // 端末の幅に合わせて切らない。期間の列を切ると、行を見分けられなくなる。端末が狭いときは、折り返しを端末に任せる。
      width: undefined,
    },
  );
}
