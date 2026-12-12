import type { RunResult } from "@/shared/api-types";

const MINUTE_MS = 60_000;

/**
 * 経った時間を、分の単位で書く(`12 分`、`1 時間 5 分`)。秒は切り捨てる。
 *
 * 表示は1分ごとに変えるので、秒は出さない。
 *
 * @param ms 経った時間(ミリ秒)。時計のずれで負になっても、1分未満として書く。
 * @returns 書いた文字列。1分未満は `1 分未満`、ちょうどの時間は `1 時間`。
 */
export function formatMinutes(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 1) return "1 分未満";
  if (minutes < 60) return `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 時間` : `${hours} 時間 ${rest} 分`;
}

/**
 * 実行の時間を、画面と `afkctl show` が同じ書き方で出す(`6 分`、`6 分（うち一時停止 3 分）`)。
 *
 * - 進行中: 始めてから今までで、一時停止していた時間を除く。ファクトリーが今動かしている時間を伝えるため
 * - 終わった実行: 始めてから終わるまで。一時停止が1分以上あれば、その長さを添える
 * - 一時停止中: 動いていた時間(`activeMs`)
 *
 * 動いていた時間(`activeMs`)は、時間の上限が数える時間で、エージェントと `setup`、`checks` のコマンドの分だけである。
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
    : `${total}（うち一時停止 ${formatMinutes(run.pausedMs)}）`;
}

/**
 * 金額を、ドルの小数2桁で書く(`$1.23`)。
 *
 * @param amount 金額(米ドル)。
 * @returns 書いた文字列。
 */
export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
