import type { Factory } from "@/client/features/factory/api/factory-api";
import { formatReleaseTime } from "@/shared/date-format";
import { usageWindowLabel } from "@/shared/usage-window-label";

// 使用率(0 から 1)を、切り捨てた百分率にする。
// 四捨五入すると、しきい値に届く前に、しきい値と同じ値を出してしまうため。
// 0.29 * 100 が 28.999… になるような小数の誤差は、先に小数第2位で丸めて消す。
function toPercent(utilization: number): number {
  return Math.floor(Math.round(utilization * 10000) / 100);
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
 * @returns 枠ごとに1文。日本語の文。
 */
export function usageLines(
  usage: Factory["usage"],
  now: Date,
): readonly string[] {
  const lines = (usage?.windows ?? []).flatMap((window) => {
    const resetsAt = new Date(window.resetsAt);
    if (resetsAt.getTime() <= now.getTime()) return [];
    return [
      `${usageWindowLabel(window.key)}: ${toPercent(window.utilization)}%（${formatReleaseTime(resetsAt, now)} に戻ります）`,
    ];
  });
  return lines.length === 0
    ? ["今の使用率は、まだ受け取っていません。"]
    : lines;
}
