import type { RunResult } from "@/shared/api-types";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/**
 * 経った時間を書く(`12分`、`1時間5分`、`2日4時間`)。秒は切り捨てる。
 *
 * 表示は1分ごとに変えるので、秒は出さない。
 * 24時間以上は日と時間で書き、分は切り捨てる。何日かを、読む人に計算させないため。
 *
 * @param ms 経った時間(ミリ秒)。時計のずれで負になっても、1分未満として書く。
 * @returns 書いた文字列。1分未満は `1分未満`、ちょうどの時間は `1時間`、ちょうどの日は `2日`。
 */
export function formatMinutes(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 1) return "1分未満";
  if (minutes < MINUTES_PER_HOUR) return `${minutes}分`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) {
    const restMinutes = minutes % MINUTES_PER_HOUR;
    return restMinutes === 0 ? `${hours}時間` : `${hours}時間${restMinutes}分`;
  }
  const days = Math.floor(hours / HOURS_PER_DAY);
  const restHours = hours % HOURS_PER_DAY;
  return restHours === 0 ? `${days}日` : `${days}日${restHours}時間`;
}

/**
 * 短い経過を、秒まで書く(`40秒`、`1分48秒`)。秒より下は切り捨てる。
 *
 * @param ms 経過(ミリ秒)。
 * @returns 書いた文字列。
 */
export function formatSeconds(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60
    ? `${seconds}秒`
    : `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
}

/**
 * 実行の時間を、画面と `afktory show` が同じ書き方で出す(`6分`、`6分（うち一時停止3分）`)。
 *
 * - 進行中: 始めてから今までで、一時停止していた時間を除く。ファクトリーが今動かしている時間を伝えるため
 * - 終わった実行: 始めてから終わるまで。一時停止が1分以上あれば、その長さを添える
 * - 一時停止中: 動いていた時間(`activeMs`)
 *
 * 動いていた時間(`activeMs`)は、時間の上限が数える時間で、エージェントと、設定のファイルに書いたコマンドの分だけである。
 * 複製の更新、push、PR の作成と、一時停止していた間を含まないので、終わった実行の長さとしては出さない。
 *
 * @param run 実行の結果、始めた時刻と終わった時刻(ISO 8601。終わっていなければ null)、動いていた時間と一時停止していた時間(ミリ秒)。
 * @param now 今の時刻(エポックからのミリ秒)。進行中の実行にだけ使う。
 * @returns 書いた文字列。
 */
export function runTimeText(
  run: {
    readonly result: RunResult;
    readonly startedAt: string;
    readonly finishedAt: string | null;
    readonly activeMs: number;
    readonly pausedMs: number;
  },
  now: number,
): string {
  const startedMs = Date.parse(run.startedAt);
  if (run.result === "running") {
    return formatMinutes(now - startedMs - run.pausedMs);
  }
  if (run.finishedAt === null) return formatMinutes(run.activeMs);
  const total = formatMinutes(Date.parse(run.finishedAt) - startedMs);
  return run.pausedMs < MINUTE_MS
    ? total
    : `${total}（うち一時停止${formatMinutes(run.pausedMs)}）`;
}

/**
 * 金額を、ドルの小数2桁で書く(`$1.23`、`$1,144.98`)。3桁ごとに区切る。
 *
 * @param amount 金額(米ドル)。
 * @returns 書いた文字列。
 */
export function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
