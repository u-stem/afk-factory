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
