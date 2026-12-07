/**
 * 読み直しに失敗して、前に読めた値を出している画面のルートを覚える入れ物。
 *
 * ルート(`route.id`)ごとに、前の値で答えているかを持つ。画面を移っても、前の画面の分が残るので、使う側は、今出しているルートだけを見る。
 * 変わったときだけ、聞き手に知らせる。`snapshot` は、変わらない間は同じ値を返す(`useSyncExternalStore` の決まり)。
 */
export function createStaleTracker() {
  let stale: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  return {
    /** `routeId` のルートが、前の値で答えているかを覚える。 */
    mark: (routeId: string, isStale: boolean): void => {
      if (stale.has(routeId) === isStale) return;
      const next = new Set(stale);
      if (isStale) next.add(routeId);
      else next.delete(routeId);
      stale = next;
      for (const listener of listeners) listener();
    },
    /** 前の値で答えているルートの一覧。 */
    snapshot: (): ReadonlySet<string> => stale,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** アプリで1つの入れ物。loader が書き込み、`useStaleData` が読む。 */
export const staleData = createStaleTracker();

/** loader が、前の値で答えているかを知らせる。`createReloadSafeLoader` の `report` に渡す。 */
export const markStale = staleData.mark;
