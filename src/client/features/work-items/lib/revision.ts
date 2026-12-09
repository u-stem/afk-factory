/** 修正依頼の本文の名前。依頼のダイアログの欄と、実行の回に出す依頼の見出しに使う。 */
export const REQUEST_CONTENT_LABEL = "依頼の内容";

/** 修正が続いていることを、依頼のダイアログで知らせ始める、修正の実行の数。 */
export const REVISION_STREAK_FROM = 3;

/** 回の並びから、修正の実行を数えるのに使う、実行の項目。 */
type RunOrigin = {
  readonly id: string;
  readonly attempt: number;
  readonly originRunId: string | null;
};

/**
 * 今の PR に、これまで足した修正の実行の数を返す。
 *
 * 今の PR は、PR を作る側の実行のうち、一番新しいものが作った(`originRunId` が null の実行)。
 * その実行を指す修正の実行を、結果によらず数える。PR を閉じてやり直した後は、前の PR への修正は数えない。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 修正の実行の数。PR を作った実行がなければ 0。
 */
export function revisionStreak(runs: readonly RunOrigin[]): number {
  const origin = runs.find((run) => run.originRunId === null);
  if (origin === undefined) return 0;
  return runs.filter((run) => run.originRunId === origin.id).length;
}

/**
 * 依頼のダイアログの、修正が続いていることを知らせる文を決める。
 *
 * 数を禁じる上限ではない。やり直すと最初から作り直せることを、静かに添える。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 修正の実行が `REVISION_STREAK_FROM` 以上のときの文。そうでなければ undefined。
 */
export function revisionStreakNotice(
  runs: readonly RunOrigin[],
): string | undefined {
  const count = revisionStreak(runs);
  return count < REVISION_STREAK_FROM
    ? undefined
    : `修正が ${count} 回続いています。PR を閉じてやり直すと、最初から作り直せます`;
}

/**
 * 実行を始めていない依頼が、始まったときに何回目になるかを返す。回数は、作業項目の実行の回数に続く。
 *
 * @param runs 作業項目の実行。
 * @returns 一番大きい回数の次の数。実行がなければ 1。
 */
export function queuedAttemptNumber(
  runs: readonly Pick<RunOrigin, "attempt">[],
): number {
  return runs.reduce((largest, run) => Math.max(largest, run.attempt), 0) + 1;
}
