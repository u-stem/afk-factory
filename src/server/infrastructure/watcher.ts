/**
 * 定期に呼ぶ見張りの1回を流す関数を作る。
 *
 * 失敗してもサーバーは止めず、`Failed to <label>:` で記録して、次の回にまた試す。
 * 前の回が終わっていなければ、その回は飛ばす。遅い gh などで、同じ仕事を重ねて動かさないため。
 *
 * @param label 失敗の記録に入れる、仕事の名前。動詞から始める英語の句。
 * @param task 1回分の仕事。
 * @param logError 失敗の記録の出し先。省くと `console.error`。テストが差し替える。
 * @returns タイマーから呼ぶ関数。仕事の終わりを待たずに返る。
 */
export function createWatcher(
  label: string,
  task: () => Promise<void>,
  logError: (message: string, error: unknown) => void = console.error,
): () => void {
  let running = false;
  return () => {
    if (running) return;
    running = true;
    task()
      .catch((error: unknown) => {
        logError(`Failed to ${label}:`, error);
      })
      .finally(() => {
        running = false;
      });
  };
}
