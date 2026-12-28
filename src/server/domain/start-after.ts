/**
 * 開始日時に選べる、いちばん先までの長さ(ミリ秒)。366日。
 *
 * 年の打ち間違い(2026 を 2062 にするなど)を断るための上限である。
 * 端末は、年を省いた日時を、次に来るその日時にする。閏日を挟んでも1年以内に来るので、366日あれば、どの日時も受けられる(2月29日だけは、先の年になると断る)。
 */
export const START_AFTER_MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * 開始日時が、まだ来ていないかを答える。来ていなければ、着手待ちのタスクを始めない。
 *
 * 開始日時ちょうどは、来たものとして扱う。
 *
 * @param startAfter タスクの開始日時。null か undefined なら、待たない。
 * @param now 今の時刻。
 */
export function waitsForStartAfter(
  startAfter: Date | null | undefined,
  now: Date,
): boolean {
  return startAfter != null && startAfter.getTime() > now.getTime();
}

/**
 * 新しく渡された開始日時を、受けてよいかを答える。
 *
 * 今より後で、`START_AFTER_MAX_AHEAD_MS` より先でない日時だけを受ける。読めない日時は受けない。
 *
 * @param startAfter 渡された開始日時。
 * @param now 今の時刻。
 */
export function acceptsStartAfter(startAfter: Date, now: Date): boolean {
  return (
    waitsForStartAfter(startAfter, now) &&
    startAfter.getTime() - now.getTime() <= START_AFTER_MAX_AHEAD_MS
  );
}
