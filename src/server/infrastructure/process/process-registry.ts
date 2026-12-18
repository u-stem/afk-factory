import type { ProcessLedger } from "@/server/infrastructure/process/process-ledger";

/**
 * 動いている子のプロセスの止め方を持ち、まとめて止める。
 *
 * サーバーを止めるときと、`bun --hot` で差し替えるときに、子のプロセスを残さないために使う。
 */
export type ProcessRegistry = {
  /**
   * 子のプロセスの止め方を登録する。
   *
   * `stopAll` の後に呼ぶと、登録せずに、すぐ `stop` を呼ぶ。
   * 差し替えられた古い評価の流れが、止めた後に、新しい子のプロセスを起動し続けないため。
   * 置き場(`ledger`)があれば、子のプロセスグループも記録する。サーバーが強制終了で終わっても、次の起動が、残った子を止められるようにするため。
   *
   * @param stop 子のプロセスをプロセスグループごと止める関数。呼んだ側の待ちも終わらせる。
   * @param pid `detached` で起動した子の pid。プロセスグループの ID でもある。
   * @returns 登録を外す関数。子のプロセスが終わったら呼ぶ。記録も消す。
   */
  track(stop: () => void, pid: number): () => void;
  /** 登録してあるすべての子のプロセスを止め、登録を空にする。その後は、登録を受け付けず、すぐ止める。 */
  stopAll(): void;
};

/**
 * 子のプロセスの止め方を持つ、空の `ProcessRegistry` を作る。
 *
 * @param options `ledger` は、子のプロセスグループを記録する置き場。省くと、記録しない。
 * @returns 空の登録。サーバーに1つだけ作り、子のプロセスを起動するものに渡す。
 */
export function createProcessRegistry(options?: {
  readonly ledger?: Pick<ProcessLedger, "record">;
}): ProcessRegistry {
  const stops = new Set<() => void>();
  let closed = false;
  return {
    track(stop, pid) {
      if (closed) {
        stop();
        return () => {};
      }
      stops.add(stop);
      const forget = options?.ledger?.record(pid);
      return () => {
        stops.delete(stop);
        forget?.();
      };
    },
    stopAll() {
      closed = true;
      const running = [...stops];
      stops.clear();
      for (const stop of running) stop();
    },
  };
}
