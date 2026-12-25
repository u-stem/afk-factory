import type { StageUsages } from "@/client/features/factory/api/stage-usage-api";
import { formatMinutes } from "@/shared/duration";
import type { LimitedStage } from "@/shared/stage-limit-text";

// 上限の欄と比べる目安なので、小数1桁に丸める。丸めて 0 になる額は、使わなかったように読めるので、そう書かない。
function usdText(amount: number): string {
  const text = amount.toFixed(1);
  return text === "0.0" ? "0.1米ドル未満" : `${text}米ドル`;
}

// 分けて読むレビューでは、読み手とまとめ役の1人ずつの固定の上限で止まった回と、全体の上限で止まった回を、記録で見分けられない。
// 全体の上限を上げれば減ると読ませないよう、両方を含むことを書く。
const stoppedText = (stage: LimitedStage) =>
  stage === "prePrReviewTotal"
    ? "足した読み手かまとめ役が、固定の上限か全体の上限で止まったのは"
    : "上限で止まったのは";

/**
 * 工程の上限の欄に添える、最近の実績の文。
 *
 * @param usages 工程ごとの実績。一度も読めていなければ null。
 * @param stage 工程。
 * @returns 実績の文。記録がないときと、読めないときは、そのことを言う文。
 */
export function stageUsageText(
  usages: StageUsages | null,
  stage: LimitedStage,
): string {
  if (usages === null) {
    return "実績を読めませんでした。上限は変えられます。";
  }
  const usage = usages[stage];
  if (usage === null) return "この工程の記録はまだありません。";
  const spent = (costUsd: number, activeMs: number) =>
    `${usdText(costUsd)}・${formatMinutes(activeMs)}`;
  const average = spent(usage.averageCostUsd, usage.averageActiveMs);
  const max = spent(usage.maxCostUsd, usage.maxActiveMs);
  return `最近の${usage.count}件: 平均${average}、最大${max}。${stoppedText(stage)}${usage.stoppedCount}回です。`;
}
