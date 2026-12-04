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
