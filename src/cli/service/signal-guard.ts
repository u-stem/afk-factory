// 受けたら、終えずに、覚えておくシグナル。更新の途中で、半端な状態で終えないため。
const GUARDED_SIGNALS = ["SIGINT", "SIGHUP", "SIGTERM"] as const;

/** `guardSignals` が返す、シグナルの見張り。 */
export type SignalGuard = {
  /** 見張っている間に、シグナルを受けたか。 */
  readonly interrupted: () => boolean;
  /** 見張りをやめる。以後のシグナルは、元の扱いに戻る。 */
  readonly release: () => void;
};

/**
 * Ctrl-C(SIGINT)、端末を閉じたとき(SIGHUP)、終了の合図(SIGTERM)を、受けても終えないようにする。
 *
 * 受けたら、受けたことを覚えて、`onSignal` を呼ぶ。続きをやめるかは、呼んだ側が、区切りで決める。
 * サービスを外した後に、`afkctl` が終わると、止めたまま、半端に更新された状態が残るため、使う。
 *
 * @param onSignal 最初のシグナルを受けたときに、1回だけ呼ぶ。
 */
export function guardSignals(onSignal: () => void): SignalGuard {
  let received = false;
  const handler = () => {
    if (received) return;
    received = true;
    onSignal();
  };
  for (const signal of GUARDED_SIGNALS) process.on(signal, handler);
  return {
    interrupted: () => received,
    release: () => {
      for (const signal of GUARDED_SIGNALS) process.off(signal, handler);
    },
  };
}
