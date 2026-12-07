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
 * @returns `record` は、入力があったと覚える。`isActive` は、最後の入力から `windowMs` が経っていなければ true。
 */
export function createActivityTracker(deps: {
  readonly now: () => number;
  readonly windowMs: number;
}) {
  let last = deps.now();
  return {
    record: () => {
      last = deps.now();
    },
    isActive: () => deps.now() - last < deps.windowMs,
  };
}

/**
 * 人が、今このページを見ているか。
 *
 * ページが見えていて、フォーカスがあって、最近入力があるときだけ、見ているとみなす。
 * 見ているときは、通知を出さない(`planNotifications`)。見ていなければ、見えていてフォーカスがあっても、通知を出す。
 *
 * @param state `visible` はページが見えているか。`focused` はフォーカスがあるか。`active` は最近入力があったか。
 */
export function isLookingAtPage(state: {
  readonly visible: boolean;
  readonly focused: boolean;
  readonly active: boolean;
}): boolean {
  return state.visible && state.focused && state.active;
}
