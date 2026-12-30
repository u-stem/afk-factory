/**
 * 仕事を1つずつ流す錠を作る。
 *
 * 錠を通した仕事は、前に渡した仕事が終わってから始まる。前の仕事が失敗しても、次の仕事は流す。
 * 渡した順に流すので、先に渡した仕事が先に動く。
 *
 * @returns 仕事を受け取り、順番が来たら流して、その結果を返す関数。
 */
export function createLock(): <T>(task: () => Promise<T>) => Promise<T> {
  let last: Promise<void> = Promise.resolve();
  return async <T>(task: () => Promise<T>): Promise<T> => {
    const previous = last;
    const { promise, resolve } = Promise.withResolvers<void>();
    last = promise;
    await previous;
    try {
      return await task();
    } finally {
      resolve();
    }
  };
}

/**
 * 鍵ごとに、仕事を1つずつ流す錠を作る。
 *
 * 同じ鍵の仕事は、`createLock` と同じく、渡した順に1つずつ流す。違う鍵の仕事は、待ち合わせない。
 * 再入できない。錠の中の仕事が、同じ鍵でこの錠をもう一度取ると、自分の終わりを待って止まる。
 * 鍵ごとの順番は、その鍵の仕事がすべて終わると捨てる。
 *
 * @returns 鍵と仕事を受け取り、その鍵の順番が来たら流して、結果を返す関数。
 */
export function createKeyedLock(): <T>(
  key: string,
  task: () => Promise<T>,
) => Promise<T> {
  const turns = new Map<
    string,
    { readonly run: ReturnType<typeof createLock>; waiting: number }
  >();
  return async <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const turn = turns.get(key) ?? { run: createLock(), waiting: 0 };
    turns.set(key, turn);
    turn.waiting += 1;
    try {
      return await turn.run(task);
    } finally {
      turn.waiting -= 1;
      if (turn.waiting === 0) turns.delete(key);
    }
  };
}

/**
 * 鍵ごとの錠を、順番を待つ時間に上限のあるものに包む。
 *
 * 画面のための読み出しのように、待ち続けるより、読めないと答えるほうがよい仕事に使う。
 * 上限は、順番を待つ間だけに掛かる。順番が来て始まった仕事は、終わるまで待つ。
 *
 * @param lock 鍵ごとの錠(`createKeyedLock`)。
 * @param limitMs 順番を待つ時間の上限(ミリ秒)。
 * @returns 錠と同じ形の関数。上限までに順番が来なければ undefined を返し、その仕事は、後で順番が来ても流さない。
 */
export function limitWait(
  lock: ReturnType<typeof createKeyedLock>,
  limitMs: number,
): <T>(key: string, task: () => Promise<T>) => Promise<T | undefined> {
  return async <T>(key: string, task: () => Promise<T>) => {
    const { promise: gaveUp, resolve: giveUp } =
      Promise.withResolvers<undefined>();
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      giveUp(undefined);
    }, limitMs);
    const done = lock(key, async () => {
      clearTimeout(timer);
      return late ? undefined : task();
    });
    return Promise.race([done, gaveUp]);
  };
}
