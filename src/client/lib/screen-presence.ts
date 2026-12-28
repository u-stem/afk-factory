/** 画面を使っていることを、サーバーに知らせる間隔(ミリ秒)。サーバーが「見ている」とみなす長さ(`SCREEN_WATCHED_MS`)より、十分に短くする。 */
export const PRESENCE_INTERVAL_MS = 15 * 1000;

/**
 * 人が画面を使っているしるしにする入力のイベント。
 *
 * 通知の `ACTIVITY_EVENTS` と違い、スクロールは入れない。席を離れた画面が自分で読み込み直したときに、位置を戻す動きでも起きるためである。
 */
export const PRESENCE_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
] as const;

/**
 * 入力があったことを、間を空けて知らせる。
 *
 * 知らせるのは、入力があったときだけである。開いただけの画面と、席を離れた画面は、知らせない。
 *
 * @param deps `now` は今の時刻(ミリ秒)。`inFront` は、画面が見えていて、フォーカスがあるか。`report` は知らせる関数。
 * @returns 入力のたびに呼ぶ関数。
 */
export function createPresenceReporter(deps: {
  readonly now: () => number;
  readonly inFront: () => boolean;
  readonly report: () => void;
}): () => void {
  let last: number | null = null;
  return () => {
    const now = deps.now();
    if (last !== null && now - last < PRESENCE_INTERVAL_MS) return;
    if (!deps.inFront()) return;
    last = now;
    deps.report();
  };
}
