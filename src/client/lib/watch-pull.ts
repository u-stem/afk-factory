import { pullAxis } from "@/client/lib/pull-down";

/** 下へ引く指の動きを受け取る関数。 */
type PullHandlers = {
  /** 触れたときに、引き始めてよいか。触れた所の中身が途中まで流れているときと、文字を選んでいるときは、聞かずに引かない。 */
  readonly starts: () => boolean;
  /** 引く動きだと分かったとき。 */
  readonly onStart: () => void;
  /** 引いている間。渡すのは、触れた所から下へ動いた長さである。 */
  readonly onMove: (dy: number) => void;
  /**
   * 引くのをやめたとき。渡すのは、離す直前の、下への速さ(ピクセル毎ミリ秒)である。
   * 離したのではなく、2本目の指が触れたか、途中で見張りを止めたなら null。
   */
  readonly onEnd: (velocity: number | null) => void;
};

// 触れた所が、流して途中まで進んだものの中か。その中で下へ動く指は、前へ戻って読むためのものである。
function isScrolledDown(target: EventTarget | null, pane: HTMLElement) {
  let element = target instanceof Element ? target : null;
  while (element !== null && element !== pane) {
    if (element.scrollTop > 0) return true;
    element = element.parentElement;
  }
  return false;
}

// 触れた所で、文字を選んでいるか。そこで動く指は、選ぶ範囲を変えるためのものである。
function hasSelection(target: EventTarget | null) {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  ) {
    return target.selectionStart !== target.selectionEnd;
  }
  // `type` では見分けられない。入力欄の中の選択も、`Range` になるためである。
  return document.getSelection()?.isCollapsed === false;
}

/**
 * 要素の上で、下へ引く指を見張る。引いている間は、ブラウザが中身を流すのを止める。
 *
 * @param element 見張る要素。中のどこから引いてもよい。
 * @param handlers 動きを受け取る関数。
 * @returns 見張るのをやめる関数。引いている途中なら、`onEnd` に null を渡して終える。
 */
export function watchPull(
  element: HTMLElement,
  { starts, onStart, onMove, onEnd }: PullHandlers,
): () => void {
  let start: { x: number; y: number; t: number } | undefined;
  let pulling = false;
  let trail: { y: number; t: number }[] = [];

  const finish = (velocity: number | null) => {
    const pulled = pulling;
    start = undefined;
    pulling = false;
    if (pulled) onEnd(velocity);
  };
  const begin = (event: TouchEvent) => {
    // 2本目の指(拡大)が触れたら、やめる。
    finish(null);
    trail = [];
    const touch = event.touches[0];
    start =
      touch === undefined ||
      event.touches.length > 1 ||
      isScrolledDown(event.target, element) ||
      hasSelection(event.target) ||
      !starts()
        ? undefined
        : { x: touch.clientX, y: touch.clientY, t: event.timeStamp };
  };
  // 引く動きか。向きがまだ決まらない間も、下へ向かっていれば、ブラウザが中身を流し始めないよう止めておく。
  // 流し始めた後では、もう止められないためである。
  const pulls = (event: TouchEvent, dx: number, dy: number, held: number) => {
    if (pulling) return true;
    const axis = pullAxis(dx, dy, held);
    if (axis === "other" || !event.cancelable) {
      start = undefined;
      return false;
    }
    if (axis === "down") {
      pulling = true;
      onStart();
      return true;
    }
    if (dy > Math.abs(dx)) event.preventDefault();
    return false;
  };
  const move = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (start === undefined || touch === undefined) return;
    const dy = touch.clientY - start.y;
    const held = event.timeStamp - start.t;
    if (!pulls(event, touch.clientX - start.x, dy, held)) return;
    event.preventDefault();
    trail = [...trail.slice(-5), { y: touch.clientY, t: event.timeStamp }];
    onMove(dy);
  };
  const end = (event: TouchEvent) => {
    const first = trail[0];
    const last = trail.at(-1);
    if (event.type === "touchcancel") {
      finish(null);
      return;
    }
    finish(
      first === undefined || last === undefined || event.timeStamp <= first.t
        ? 0
        : (last.y - first.y) / (event.timeStamp - first.t),
    );
  };

  const listening = new AbortController();
  const { signal } = listening;
  element.addEventListener("touchstart", begin, { signal, passive: true });
  element.addEventListener("touchmove", move, { signal, passive: false });
  element.addEventListener("touchend", end, { signal });
  element.addEventListener("touchcancel", end, { signal });
  return () => {
    listening.abort();
    // 引いている途中で、幅が広がったときなど。離しても知らせが届かないので、ここで終える。
    finish(null);
  };
}
