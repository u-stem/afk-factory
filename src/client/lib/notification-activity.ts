/** 最後の入力から、人が画面を見ているとみなす長さ(ミリ秒)。 */
export const ACTIVITY_WINDOW_MS = 60 * 1000;

/** 人が画面を使っているしるしにする入力のイベント。ポインターの押下と動き、キー、ホイール、スクロール、タッチ。 */
export const ACTIVITY_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "scroll",
  "touchstart",
] as const;

/**
 * 人が最後に入力した時刻を覚える。
 *
 * 前に置いたまま席を離れたタブは、見えていて、フォーカスもあるままである。そこで、入力が途絶えたら、見ていないとみなすために使う。
 * 作った時刻は、入力があったものとする。ページを開いた直後に、まだ何も触っていなくても、見ているとみなすため。
 *
 * @param deps `now` は今の時刻(ミリ秒)を返す関数。`windowMs` は、最後の入力から、見ているとみなす長さ。
 * @returns `record` は、入力があったと覚える。`forget` は、覚えた入力を捨てる(離席を始めたとき)。
 *   `isActive` は、最後の入力から `windowMs` が経っていなければ true。捨てた後は、次の入力まで false。
 */
export function createActivityTracker(deps: {
  readonly now: () => number;
  readonly windowMs: number;
}) {
  let last: number | null = deps.now();
  return {
    record: () => {
      last = deps.now();
    },
    // 入力の記録を捨てる。次の入力まで、見ているとみなさない。
    forget: () => {
      last = null;
    },
    isActive: () => last !== null && deps.now() - last < deps.windowMs,
  };
}

/**
 * 人が、今このページを見ているか。
 *
 * ページが見えていて、フォーカスがあって、最近入力があるときだけ、見ているとみなす。
 * 離席中は、ページが見えていても、人は離れているので、見ていないとみなす。
 * 見ているときは、通知を出さない(`planNotifications`)。見ていなければ、見えていてフォーカスがあっても、通知を出す。
 *
 * @param state `visible` はページが見えているか。`focused` はフォーカスがあるか。`active` は最近入力があったか。
 *   `away` は離席中か。
 */
export function isLookingAtPage(state: {
  readonly visible: boolean;
  readonly focused: boolean;
  readonly active: boolean;
  readonly away: boolean;
}): boolean {
  return state.visible && state.focused && state.active && !state.away;
}
