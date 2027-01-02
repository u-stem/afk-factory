import type { Factory } from "@/client/features/factory/api/factory-api";
import { isCodexModel } from "@/client/features/factory/lib/launch-choice";
import { formatReleaseTime } from "@/shared/date-format";
import {
  isCodexWindow,
  isFiveHourWindow,
  usageWindowLabel,
} from "@/shared/usage-window-label";

// 使用率(0 から 1)を、切り捨てた百分率にする。
// 四捨五入すると、しきい値に届く前に、しきい値と同じ値を出してしまうため。
// 0.29 * 100 が 28.999… になるような小数の誤差は、先に小数第2位で丸めて消す。
function toPercent(utilization: number): number {
  return Math.floor(Math.round(utilization * 10000) / 100);
}

/**
 * アシスタントが使う利用の枠のどれかが、新しく着手しない使用率に届いているかを決める。
 *
 * アシスタントが、作業と分け合う枠の残りを知らせるために使う。アシスタントは基本のモデルで動くので、見るのは、その CLI の枠だけである。
 * サーバーの `blockingUsageWindow` と同じ決め方である(食い違いは `usage-server-parity.small.test.ts` が見つける)。
 * サーバーが答える `usageBlockingWindow` は、自動進行がそのために待っている間だけ持つので、ここで決める。
 *
 * @param factory ファクトリーの状態。読めていなければ null。
 * @param now 今の時刻。戻る時刻を過ぎた枠は、使用率を 0 とみなす。
 */
export function isOverUsageThreshold(
  factory: Pick<Factory, "usage" | "settings"> | null,
  now: Date,
): boolean {
  if (factory === null) return false;
  const { usage, settings } = factory;
  const usesCodex = isCodexModel(settings.agentModel);
  return (usage?.windows ?? []).some((window) => {
    if (isCodexWindow(window.key) !== usesCodex) return false;
    if (new Date(window.resetsAt).getTime() <= now.getTime()) return false;
    const percent = isFiveHourWindow(window.key)
      ? settings.usageThresholdPercent
      : settings.weeklyUsageThresholdPercent;
    // 割合どうしで比べる。百分率に直すと、丸めで食い違うため。
    return window.utilization >= percent / 100;
  });
}

/**
 * 設定の画面に出す、最後に見た利用の枠ごとの使用率の文を作る。
 *
 * 戻る時刻がまだ先の枠だけを書く。
 * 戻った枠は、着手を決めるときに使用率を 0 とみなすので、古い使用率を見せると、着手することと食い違うため。
 * 枠は、受け取った順に並べる。
 * 書ける枠がないときは、受け取っていないという1文だけを返す。
 * まだ受け取っていないときも、枠のないイベントのときも、枠がすべて戻ったときも、同じ文である。
 * 枠がないのは、まだ始まっていない枠もあるためで、プランに枠がないとは言えない。
 *
 * @param usage ファクトリーが最後に受け取った利用の状態。まだ受け取っていなければ null。
 * @param now 今の時刻。戻る時刻が過ぎたかと、今日かの判断に使う。
 * @param limit どちらの上限に添えるか。`five_hour` は5時間の枠だけ、`weekly` はほかのすべての枠を書く。枠と上限の当て方は、`isOverUsageThreshold` と同じである。
 * @returns 枠ごとに1文。日本語の文。
 */
export function usageLines(
  usage: Factory["usage"],
  now: Date,
  limit: "five_hour" | "weekly",
): readonly string[] {
  const lines = (usage?.windows ?? []).flatMap((window) => {
    if (isFiveHourWindow(window.key) !== (limit === "five_hour")) return [];
    const resetsAt = new Date(window.resetsAt);
    if (resetsAt.getTime() <= now.getTime()) return [];
    return [
      `${usageWindowLabel(window.key)}: ${toPercent(window.utilization)}%（${formatReleaseTime(resetsAt, now)} に戻ります）`,
    ];
  });
  return lines.length === 0 ? ["今の使用率はまだ受け取っていません。"] : lines;
}
