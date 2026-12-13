import type { RenderEnv } from "@/cli/context";
import { displayWidth } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import {
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_FINDING_LABELS,
} from "@/shared/review-report-text";

// 出せない数字の印。
const NONE = "—";

// 期間の数字と、区切りの表の両方に出る数字の見出し。
const LABEL = {
  pullRequestCount: "PR の件数",
  mergedCount: "マージした",
  mergedUntouched: "人の手を入れずにマージ",
  stoppedRuns: "止まった割合",
  costUsdPerMerge: "マージ1件あたりの費用",
} as const;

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
    row("レビューの回数", String(reviews.count)),
    part("コードを動かした", String(reviews.executedCount)),
    part("読むだけ", String(reviews.readOnlyCount)),
    row("レビュー1回あたりの費用", usdText(reviews.costUsdPerReview)),
    part("コードを動かした", usdText(reviews.costUsdPerExecutedReview)),
    part("読むだけ", usdText(reviews.costUsdPerReadOnlyReview)),
    row(
      "レビュー1回あたりの動いていた時間",
      minutesText(reviews.activeMsPerReview),
    ),
    row("指摘の件数", String(reviews.findingTotal)),
    ...REVIEW_FINDING_LABELS.map((label) =>
      part(
        REVIEW_FINDING_LABEL_TEXT[label],
        String(reviews.findingCounts[label]),
      ),
    ),
    row("指摘のないレビューの割合", ratioText(reviews.withoutFindings)),
    row(
      `${REVIEW_FINDING_LABEL_TEXT.must} のあるレビューの割合`,
      ratioText(reviews.withMust),
    ),
  ];
}

/**
 * 期間の数字を、見出しと値の2列の表にする。
 *
 * 見出しの幅は、全角の字を2として数え、値の始まりをそろえる。
 * 出せない数字は「—」にする。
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
    row(LABEL.pullRequestCount, String(metrics.pullRequestCount)),
    part(LABEL.mergedCount, String(metrics.mergedCount)),
    part("閉じた", String(metrics.closedCount)),
    // `unset` は人が選んだ理由ではなく、`CLOSE_REASONS` にないので、並びの後に別の行として足す。
    ...CLOSE_REASONS.map((reason) =>
      part(
        `閉じた理由: ${CLOSE_REASON_LABELS[reason]}`,
        String(metrics.closeReasonCounts[reason]),
      ),
    ),
    part(
      "閉じた理由: まだ選んでいない",
      String(metrics.closeReasonCounts.unset),
    ),
    // 主な指標。人がコミットも修正依頼も足さずにマージした割合を、人のコミットだけで数える割合の上に置く。
    row(LABEL.mergedUntouched, ratioText(metrics.mergedUntouched)),
    row(
      "人がコミットを足さずにマージ",
      ratioText(metrics.mergedWithoutHumanCommits),
    ),
    row("マージ後に revert された割合", ratioText(metrics.revertedMerges)),
    row("マージ後の CI が失敗した割合", ratioText(metrics.postMergeCiFailures)),
    row("後から不具合が見つかった割合", ratioText(metrics.laterDefects)),
    row(
      "直しの回数の平均",
      metrics.averageFixCount === null
        ? NONE
        : metrics.averageFixCount.toFixed(1),
    ),
    row(LABEL.stoppedRuns, ratioText(metrics.stoppedRuns)),
    row("やり直した回数", String(metrics.retryCount)),
    row(
      "登録から PR までの時間の中央値",
      minutesText(metrics.medianMsToPullRequest),
    ),
    row("確認待ちの時間の中央値", minutesText(metrics.medianMsInReview)),
    row(LABEL.costUsdPerMerge, usdText(metrics.costUsdPerMerge)),
    row(
      "マージ1件あたりの動いていた時間",
      minutesText(metrics.activeMsPerMerge),
    ),
    ...reviewRows(metrics.reviews),
  ];
  const width = Math.max(...rows.map((line) => displayWidth(line.label)));
  return rows.map((line) => {
    const pad = " ".repeat(width - displayWidth(line.label) + GAP);
    const label = line.part ? line.label : env.style.dim(line.label);
    return `${label}${pad}${line.value}`;
  });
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
 *
 * @param series 区切った期間の数字。
 * @param env 端末の状態。
 * @returns 出力する行。1行目は見出し。
 */
export function renderMetricsSeries(
  series: MetricsSeries,
  env: RenderEnv,
): string[] {
  const header = [
    "期間",
    LABEL.pullRequestCount,
    LABEL.mergedCount,
    LABEL.mergedUntouched,
    LABEL.stoppedRuns,
    LABEL.costUsdPerMerge,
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
      width: env.width,
    },
  );
}
