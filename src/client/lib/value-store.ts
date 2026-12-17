/**
 * 1つの値を持ち、変わったら知らせる入れ物を作る。離れた部品が、同じ値を見るために使う。
 *
 * `useSyncExternalStore` に、`subscribe` と `get` をそのまま渡せる。DOM には触れない。
 *
 * @returns `get` は今の値で、まだ置いていなければ undefined。`set` は値を置き、知らせる相手に伝える。
 *   `subscribe` は知らせる相手を足し、外す関数を返す。どれも `this` を使わないので、取り出して渡してよい。
 */
export function createValueStore<T>() {
  let current: T | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next: T) => {
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
