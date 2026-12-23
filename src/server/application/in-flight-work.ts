/**
 * サーバーが始めた、まだ終わっていない仕事の数を持つ。
 *
 * 仕事は、見張りの1回、判断(`judgeWithoutTools`)、AFK アシスタントの答え(`createAnswerQuestion`)、状態を変える API の要求である。
 * どれも、子のプロセスを起こす前や、起こした子の間で、子のプロセスがない間がある。
 * その間は、子のプロセスの数(`ChildProcesses`)だけでは、動いていないように見える。
 * 更新の前の確かめ(`Factory.inFlight`)が、その間を見落とさないために、仕事の始まりから終わりまでを数える。
 */
export type InFlightWork = {
  /**
   * 仕事が始まったことを数える。
   *
   * @returns 仕事が終わったことを数える関数。2回呼んでも、1回だけ数える。
   */
  begin(): () => void;
  /** 今動いている仕事の数。 */
  count(): number;
};

/**
 * 仕事が1つも動いていない `InFlightWork` を作る。
 *
 * @returns サーバーに1つだけ作り、仕事を始める側(見張り、判断、API)と、ファクトリーの状態を読む側に、同じものを渡す。
 */
export function createInFlightWork(): InFlightWork {
  let running = 0;
  return {
    begin() {
      running += 1;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        running -= 1;
      };
    },
    count: () => running,
  };
}
