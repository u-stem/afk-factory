/**
 * 期限までに残っている時間を返す。
 *
 * @param deadline 期限。`now` と同じ時計のミリ秒(`performance.now()` など)。
 * @param now 今の時刻。`deadline` と同じ時計のミリ秒。
 * @returns 残りのミリ秒。期限を過ぎているか、ちょうど期限なら `undefined`(もう何も始めない)。
 */
export function remainingMs(deadline: number, now: number): number | undefined {
  const left = deadline - now;
  return left > 0 ? left : undefined;
}
