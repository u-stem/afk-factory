import type { GithubIntake } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";

type Read = GithubIntake["issues"];

/**
 * 設定の「ラベルの読み込み」の行に出す、読み込み1種類の文を決める。
 *
 * 切れていれば、読まないことを出す。読んでいる間は、最後に読んだ時刻より先に、読んでいることを出す。
 * 読めなかったリポジトリがあった回は、時刻に、そのことを添える。
 *
 * @param name 種類の名前(「Issue」「PR」)。文の頭に置く。
 * @param read サーバーが答えた、読み込みの様子。
 * @param enabled 設定で入っているか。スイッチを押した直後の値を渡す。
 * @param now 今の時刻。時刻に年を添えるかを決める。
 * @param timeZone 書く時間帯。省くと、表示する場所の時間帯。
 * @returns 1行の文。
 */
export function githubIntakeText(
  name: string,
  read: Read,
  enabled: boolean,
  now: Date,
  timeZone?: string,
): string {
  if (!enabled) return `${name}: 切れているので読みません`;
  if (read.reading) return `${name}: 読んでいます`;
  if (read.lastReadAt === null) return `${name}: まだ読んでいません`;
  const at = formatDateTime(new Date(read.lastReadAt), now, timeZone);
  return read.failed
    ? `${name}: ${at} に読みましたが、読めなかったリポジトリがあります`
    : `${name}: ${at} に読みました`;
}
