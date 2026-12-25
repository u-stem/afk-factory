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
   * @param options `background` は、作業ではなく、動き続ける子(スリープの防止)のとき true。止めるときには止めるが、`activeCount` には数えない。
   * @returns 登録を外す関数。子のプロセスが終わったら呼ぶ。記録も消す。
   */
  track(
    stop: () => void,
    pid: number,
    options?: { readonly background?: boolean },
  ): () => void;
  /**
   * 子のプロセスではない待ち(試し直しの前の待ちなど)の終わらせ方を登録する。
   *
   * `stopAll` で、子のプロセスと一緒に終わらせる。
   * 置き場に記録せず、`activeCount` にも数えない。
   * `stopAll` の後に呼ぶと、登録せずに、すぐ `stop` を呼ぶ。
   *
   * @param stop 待ちを終わらせる関数。
   * @returns 登録を外す関数。待ちが終わったら呼ぶ。
   */
  trackWait(stop: () => void): () => void;
  /**
   * 今動いている、作業の子のプロセスの数。`background` の子は数えない。
   *
   * 実行のエージェント、登録の前の確かめと、パターンの判断と、アシスタントのエージェント、ログインを読む claude、
   * git、gh(どの呼び出しも)、betterleaks、setup と checks と mutation と recording と定期の確認のコマンドが、数に入る。
   * 更新の前に、何も動いていないかを見るために使う(`ChildProcesses`)。
   * 子の間の隙間は、数えない。見張りの回や判断の途中は、`InFlightWork` が見る。
   * 短い git と gh の呼び出しも数えるので、何もしていないように見えても、一瞬だけ 0 でなくなる。
   */
  activeCount(): number;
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
  // `stops` のうち、作業の子の止め方。`activeCount` が数える。
  const working = new Set<() => void>();
  let closed = false;
  return {
    track(stop, pid, trackOptions) {
      if (closed) {
        stop();
        return () => {};
      }
      stops.add(stop);
      if (trackOptions?.background !== true) working.add(stop);
      const forget = options?.ledger?.record(pid);
      return () => {
        stops.delete(stop);
        working.delete(stop);
        forget?.();
      };
    },
    trackWait(stop) {
      if (closed) {
        stop();
        return () => {};
      }
      stops.add(stop);
      return () => {
        stops.delete(stop);
      };
    },
    activeCount: () => working.size,
    stopAll() {
      closed = true;
      const running = [...stops];
      stops.clear();
      working.clear();
      for (const stop of running) stop();
    },
  };
}
