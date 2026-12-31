/**
 * 見張りの記録のログを、続けて同じ文を出さずに書く口を作る。
 *
 * 出した文は、メモリだけに持つ。
 *
 * @param log 記録の出し先。
 * @returns `log` は、続いている間に1回だけ書く。`endRound` は、見張りの1回の終わりに呼ぶ。
 */
export function createLogOnce(log: (message: string) => void) {
  const logged = new Set<string>();
  let failed = false;
  return {
    log(message: string) {
      failed = true;
      if (!logged.has(message)) log(message);
      logged.add(message);
    },
    // その回に記録がなければ、出した文を忘れる。直った後にまた起きたときは、出し直すため。
    endRound() {
      if (!failed) logged.clear();
      failed = false;
    },
  };
}
