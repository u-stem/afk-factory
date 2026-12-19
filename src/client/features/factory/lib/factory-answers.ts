/**
 * サーバーが、ファクトリーの状態の読み出しに、答えているか。
 *
 * 更新の間は、サーバーが止まる。画面は、いつから答えないかを見て、更新中のままか、戻らないかを決める。
 * 画面が読み直しに使う口(`fetchFactory`)が、答えと失敗をここに知らせる。画面のどこからでも、同じ値を読める。
 */
export type FactoryAnswers = {
  /** 最後に答えた時刻(ミリ秒)。一度も答えていなければ null。 */
  readonly answeredAt: number | null;
  /** 答えないまま、続けて失敗した回数。答えれば 0。 */
  readonly failures: number;
  /** 続けて失敗し始めた時刻(ミリ秒)。失敗が続いていなければ null。スリープの前に答えた時刻ではなく、ここから数える。 */
  readonly failingSince: number | null;
};

/** 答えの記録の入れ物。答えと失敗のたびに、聞き手に知らせる。 */
export function createFactoryAnswers(now: () => number) {
  let state: FactoryAnswers = {
    answeredAt: null,
    failures: 0,
    failingSince: null,
  };
  const listeners = new Set<() => void>();
  const set = (next: FactoryAnswers) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    /** サーバーが答えたことを覚える。続けて失敗した数は、数え直す。 */
    answered: (): void => {
      set({ answeredAt: now(), failures: 0, failingSince: null });
    },
    /** 読み出しが答えなかったことを覚える。続けて失敗し始めた時刻は、最初の失敗の時刻のままにする。 */
    failed: (): void => {
      set({
        answeredAt: state.answeredAt,
        failures: state.failures + 1,
        failingSince: state.failingSince ?? now(),
      });
    },
    /** 今の記録。変わらない間は、同じ値を返す(`useSyncExternalStore` の決まり)。 */
    snapshot: (): FactoryAnswers => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** アプリで1つの入れ物。`fetchFactory` が書き、`useUpdateOutage` が読む。 */
export const factoryAnswers = createFactoryAnswers(Date.now);
