/**
 * 通知を出すサービスワーカーの登録を、必要なときに用意して返す。
 *
 * 用意できたら、覚えて使い回す。用意できなかったとき(登録の失敗、動き出せない、時間切れ)は、覚えずに null を返す。
 * 次に呼ばれたときに、もう一度用意する。1回の失敗で、読み込み直すまで通知が出なくなるのを防ぐため。
 * 動き出すのを待つのは、時間を区切る。インストールが終わらないと、`navigator.serviceWorker.ready` は決して解決しないため。
 * 用意している間の呼び出しは、1回の用意を分け合う。
 *
 * @param deps `start` は、登録して、動き出すのを待つ関数。失敗は拒否で返す。
 *   `timeout` は、`ms` ミリ秒後に拒否する約束と、止める関数を返す。
 *   `timeoutMs` は、待つ長さ。
 * @returns `get` は、登録を返す。用意できなければ null。
 */
export function createWorkerRegistry<W>(deps: {
  readonly start: () => Promise<W>;
  readonly timeout: (ms: number) => {
    readonly promise: Promise<never>;
    readonly cancel: () => void;
  };
  readonly timeoutMs: number;
}) {
  let ready: W | undefined;
  let attempt: Promise<W | null> | undefined;

  async function begin(): Promise<W | null> {
    const limit = deps.timeout(deps.timeoutMs);
    try {
      // `start` が同期で投げても、`attempt` に入れた後で片付くよう、次の周期に回す。
      ready = await Promise.race([
        Promise.resolve().then(deps.start),
        limit.promise,
      ]);
      return ready;
    } catch {
      return null;
    } finally {
      limit.cancel();
      attempt = undefined;
    }
  }

  return {
    get: (): Promise<W | null> => {
      if (ready !== undefined) return Promise.resolve(ready);
      attempt ??= begin();
      return attempt;
    },
  };
}
