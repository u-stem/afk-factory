import type { Factory } from "@/client/features/factory/api/factory-api";
import { formatReleaseTime } from "@/client/lib/date-format";

// 使用率(0 から 1)を、切り捨てた百分率にする。
// 四捨五入すると、しきい値に届く前に、しきい値と同じ値を出してしまうため。
// 0.29 * 100 が 28.999… になるような小数の誤差は、先に小数第2位で丸めて消す。
function toPercent(utilization: number): number {
  return Math.floor(Math.round(utilization * 10000) / 100);
}

/**
 * 設定の画面に出す、最後に見た5時間の枠の使用率の文を作る。
 *
 * 枠が戻る時刻は、まだ先のときだけ添える。過ぎた時刻を、これから戻るように書かないため。
 *
 * @param usage ファクトリーが最後に受け取った利用の状態。まだ受け取っていなければ null。
 * @param now 今の時刻。戻る時刻が過ぎたかと、今日かの判断に使う。
 * @returns 日本語の文。
 */
export function usageSentence(usage: Factory["usage"], now: Date): string {
  const utilization = usage?.fiveHourUtilization ?? null;
  if (utilization === null) return "まだ使用率を受け取っていません。";
  const line = `最後に見た使用率: ${toPercent(utilization)}%`;
  const resetsAt = usage?.fiveHourResetsAt ?? null;
  if (resetsAt === null) return line;
  const at = new Date(resetsAt);
  if (at.getTime() <= now.getTime()) return line;
  return `${line}（${formatReleaseTime(at, now)} に戻ります）`;
}
