/**
 * 動いている子のプロセスの止め方を持ち、まとめて止める。
 *
 * サーバーを止めるときと、`bun --hot` で差し替えるときに、子のプロセスを残さないために使う。
 */
export type ProcessRegistry = {
  /**
   * 子のプロセスの止め方を登録する。
   *
   * @param stop 子のプロセスをプロセスグループごと止める関数。呼んだ側の待ちも終わらせる。
   * @returns 登録を外す関数。子のプロセスが終わったら呼ぶ。
   */
  track(stop: () => void): () => void;
  /** 登録してあるすべての子のプロセスを止め、登録を空にする。 */
  stopAll(): void;
};

/**
 * 子のプロセスの止め方を持つ、空の `ProcessRegistry` を作る。
 *
 * @returns 空の登録。サーバーに1つだけ作り、子のプロセスを起動するものに渡す。
 */
export function createProcessRegistry(): ProcessRegistry {
  const stops = new Set<() => void>();
  return {
    track(stop) {
      stops.add(stop);
      return () => {
        stops.delete(stop);
      };
    },
    stopAll() {
      const running = [...stops];
      stops.clear();
      for (const stop of running) stop();
    },
  };
}
