/** 定期に流す見張り1つ。`watcher.ts` の `createWatcher` などが作る関数を、間隔と組にしたもの。 */
export type ScheduledWatcher = {
  /** 1回分を始める。仕事の終わりを待たずに返る。 */
  readonly run: () => void;
  /** 次の回までの間隔(ミリ秒)。 */
  readonly everyMs: number;
};

/**
 * 間隔のタイマーの置き換え口。`setInterval` と `clearInterval` を渡す。テストが偽のタイマーに差し替える。
 *
 * `Handle` は、`set` が返す、`clear` で止めるための値。
 */
export type IntervalTimers<Handle> = {
  readonly set: (run: () => void, everyMs: number) => Handle;
  readonly clear: (handle: Handle) => void;
};

/**
 * 見張りを、表の順に、すぐ1回ずつ流す。起動のときの最初の回に使う。
 *
 * 例外は受けない。`run` は投げてはならない(投げると、残りの見張りの最初の1回が流れない)。
 * `createWatcher` などが作る関数は、失敗を自分で記録して投げない。
 *
 * @param watchers 流す見張りの表。
 */
export function runWatchersOnce(watchers: readonly ScheduledWatcher[]): void {
  for (const watcher of watchers) watcher.run();
}

/**
 * 見張りごとに間隔のタイマーを置き、まとめて止める関数を返す。
 *
 * 置くのと止めるのが同じ表から決まるので、置いたのに止まらない見張りは生まれない。
 * タイマーは表の順に置く。最初の1回は流さない(`runWatchersOnce`)。
 *
 * @param watchers 間隔で流す見張りの表。
 * @param timers 間隔のタイマー。
 * @returns 置いたタイマーをすべて止める関数。
 */
export function scheduleWatchers<Handle>(
  watchers: readonly ScheduledWatcher[],
  timers: IntervalTimers<Handle>,
): () => void {
  const handles = watchers.map((watcher) =>
    timers.set(watcher.run, watcher.everyMs),
  );
  return () => {
    for (const handle of handles) timers.clear(handle);
  };
}
