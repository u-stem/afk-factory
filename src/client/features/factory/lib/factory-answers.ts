/**
 * サーバーが、ファクトリーの状態の読み出しに、最後にいつ答えたか。
 *
 * 更新の間は、サーバーが止まる。画面は、いつから答えないかを見て、更新中のままか、戻らないかを決める。
 * 画面が読み直しに使う口(`fetchFactory`)が、答えと失敗をここに知らせる。画面のどこからでも、同じ値を読める。
 */
export type FactoryAnswers = {
  /** 最後に答えた時刻(ミリ秒)。一度も答えていなければ null。 */
  readonly answeredAt: number | null;
  /** 最後の読み出しが、答えなかったか。 */
  readonly failing: boolean;
};

/** 答えの記録の入れ物。変わったときだけ、聞き手に知らせる。 */
export function createFactoryAnswers(now: () => number) {
  let state: FactoryAnswers = { answeredAt: null, failing: false };
  const listeners = new Set<() => void>();
  const set = (next: FactoryAnswers) => {
    if (
      next.answeredAt === state.answeredAt &&
      next.failing === state.failing
    ) {
      return;
    }
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    /** サーバーが答えたことを覚える。 */
    answered: (): void => {
      set({ answeredAt: now(), failing: false });
    },
    /** 読み出しが答えなかったことを覚える。最後に答えた時刻は、そのままにする。 */
    failed: (): void => {
      set({ answeredAt: state.answeredAt, failing: true });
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
export const factoryAnswers = createFactoryAnswers(() => Date.now());
