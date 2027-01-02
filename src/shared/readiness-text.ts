import type { ReadinessAgent, ReadinessItem } from "@/shared/api-types";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

/**
 * 登録の前の確かめが挙げた、足りないもの1件の文。
 *
 * ファクトリーが決めたもの(プロダクトとリポジトリ)は、着手できない理由と同じ文にする。
 * エージェントが挙げたものは、エージェントが書いた文である。信頼しないデータなので、描くときは文字として出す。
 *
 * @param item 足りないもの1件。
 */
export function readinessItemText(item: ReadinessItem): string {
  return item.kind === "description"
    ? item.text
    : START_BLOCKER_LABELS[item.blocker];
}

/**
 * エージェントが判断を返さなかった理由の文。判断を返したときは、文を持たない。
 *
 * 判断を返さなかったときも、ファクトリーが決められる足りないものは、挙げてある。
 */
export const READINESS_AGENT_NOTES: Readonly<
  Record<ReadinessAgent, string | null>
> = {
  judged: null,
  not_logged_in:
    "エージェントのログインを確認できないので、説明の足りない点は確認していません",
  usage_limited:
    "利用の上限に達しているので、説明の足りない点は確認していません",
  timed_out:
    "時間内に判断が返らなかったので、説明の足りない点は確認していません",
  failed: "判断を得られなかったので、説明の足りない点は確認していません",
  held: "更新の準備のため、エージェントによる確認を止めています。少ししてから、もう一度確認してください",
};
