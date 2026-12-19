/** 待ちの予算。確かめるたびに、使った分を数える。 */
export type WaitBudget = {
  /** 予算を使い切ったか。呼ぶたびに、前に呼んでからの時間を数える。 */
  readonly exhausted: () => boolean;
};

/**
 * 待ちの予算を、今から数え始める。
 *
 * 期限を壁時計で決めると、待つ間に Mac がスリープしたとき(ふたを閉じたときなど)、起きた後の時刻が大きく進む。
 * 待っていないのに、期限が切れたことになり、元に戻す道の待ちまで、途中で諦めてしまう。
 * そのため、前の確かめからの経過は、1回の確かめの上限(`stepCapMs`)までしか数えない。
 * 時計が戻ったときも、数えない。
 *
 * @param now 今の時刻(ミリ秒)を返す関数。
 * @param totalMs 待つ長さの合計(ミリ秒)。
 * @param stepCapMs 1回の確かめの間に数える、長さの上限(ミリ秒)。待つ間隔と、1回の問い合わせの上限を足した長さにする。
 * @returns 予算。
 */
export function startBudget(
  now: () => number,
  totalMs: number,
  stepCapMs: number,
): WaitBudget {
  let last = now();
  let spent = 0;
  return {
    exhausted: () => {
      const current = now();
      spent += Math.min(Math.max(current - last, 0), stepCapMs);
      last = current;
      return spent >= totalMs;
    },
  };
}
