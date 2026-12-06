import {
  CLOSE_REASON_LABELS,
  CLOSE_REASONS,
} from "@/client/features/work-items/lib/close-reason";
import type { Metrics } from "@/server/domain/metrics";

// 出せない数字の印。
const NONE = "—";

// 見出しと値の間の、最も短い空白の数。
const GAP = 2;

type Row = readonly [label: string, value: string];

// 割合の型は domain の中だけで使うので、`Metrics` から取り出す。
function ratioText({ numerator, denominator }: Metrics["stoppedRuns"]): string {
  return denominator === 0
    ? NONE
    : `${Math.round((numerator / denominator) * 100)}%（${numerator} / ${denominator}）`;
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

/**
 * 期間の数字を、見出しと値の2列の表にする。
 *
 * 見出しの幅は、全角の字を2として数え(`Bun.stringWidth`)、値の始まりをそろえる。
 * 出せない数字は「—」にする。
 * 確かめのための数(`humanCommitTotal`、`uncountedMergeCount`)は出さない。
 *
 * @param metrics 期間の数字。
 * @param period 指定された日付。1行目に出す。
 * @returns 改行で区切った表。末尾に改行は付けない。
 */
export function formatMetrics(
  metrics: Metrics,
  period: {
    readonly since: string | undefined;
    readonly until: string | undefined;
  },
): string {
  const rows: Row[] = [
    ["期間", periodText(period)],
    ["PR の件数", String(metrics.pullRequestCount)],
    ["  マージした", String(metrics.mergedCount)],
    ["  閉じた", String(metrics.closedCount)],
    // `unset` は人が選んだ理由ではなく、`CLOSE_REASONS` にないので、並びの後に別の行として足す。
    ...CLOSE_REASONS.map((reason): Row => [
      `  閉じた理由: ${CLOSE_REASON_LABELS[reason]}`,
      String(metrics.closeReasonCounts[reason]),
    ]),
    ["  閉じた理由: まだ選んでいない", String(metrics.closeReasonCounts.unset)],
    [
      "人がコミットを足さずにマージ",
      ratioText(metrics.mergedWithoutHumanCommits),
    ],
    [
      "直しの回数の平均",
      metrics.averageFixCount === null
        ? NONE
        : metrics.averageFixCount.toFixed(1),
    ],
    ["止まった割合", ratioText(metrics.stoppedRuns)],
    ["やり直した回数", String(metrics.retryCount)],
    [
      "登録から PR までの時間の中央値",
      minutesText(metrics.medianMsToPullRequest),
    ],
    [
      "マージ1件あたりの費用",
      metrics.costUsdPerMerge === null
        ? NONE
        : `$${metrics.costUsdPerMerge.toFixed(2)}`,
    ],
    ["マージ1件あたりの動いていた時間", minutesText(metrics.activeMsPerMerge)],
  ];
  const width = Math.max(...rows.map(([label]) => Bun.stringWidth(label)));
  return rows
    .map(
      ([label, value]) =>
        `${label}${" ".repeat(width - Bun.stringWidth(label) + GAP)}${value}`,
    )
    .join("\n");
}
