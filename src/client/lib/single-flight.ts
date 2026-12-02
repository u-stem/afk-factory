/**
 * 実行中は新しく始めず、実行中の Promise を返す関数を作る。同じ操作を素早く続けて求められても、1回だけ動かすために使う。
 *
 * 2回目に呼んだ側も、本当に終わるまで待てる。終わったら(失敗しても)、次の呼び出しで新しく始める。
 *
 * @returns 処理を始める関数を受け取り、その Promise を返す関数。実行中なら、受け取った関数は呼ばず、実行中の Promise を返す。
 */
export function createSingleFlight<T>(): (
  start: () => Promise<T>,
) => Promise<T> {
  // 実行中の処理。終わったら空に戻す。
  let running: Promise<T> | null = null;
  return (start) => {
    if (running !== null) return running;
    const started = start().finally(() => {
      running = null;
    });
    running = started;
    return started;
  };
}

/**
 * 同じ鍵の処理を、実行中は重ねて始めない関数を作る。鍵が違えば、同時に動かす。
 *
 * @returns 鍵と処理を受け取る関数。同じ鍵が実行中なら、処理を呼ばずにすぐ解決する。
 *   そうでなければ処理を始め、終わったら(失敗しても)鍵を空ける。処理の失敗は、返す Promise にそのまま伝わる。
 */
export function createKeyedSingleFlight<K>(): (
  key: K,
  run: () => Promise<void>,
) => Promise<void> {
  const running = new Set<K>();
  return async (key, run) => {
    if (running.has(key)) return;
    running.add(key);
    try {
      await run();
    } finally {
      running.delete(key);
    }
  };
}
