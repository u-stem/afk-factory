import {
  animate,
  type MotionValue,
  useIsPresent,
  useMotionValue,
} from "motion/react";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { SHEET_SPRING } from "@/client/lib/motion";
import { completesPull, pullAxis, pullOffset } from "@/client/lib/pull-down";

/** 下へ引く動きの、今の様子。`PullDownBackdrop` と `PullDownPane` に渡す。 */
export type PullDown = {
  /** 面の、下へのずれ。 */
  readonly y: MotionValue<number>;
  /** 下へ払って閉じられる面か。 */
  readonly enabled: boolean;
  /** 払って閉じ、下へ抜けている途中か。動きを減らす設定では、抜けずに消えるので、いつも偽である。 */
  readonly leaving: boolean;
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
 * 画面いっぱいの面を、指で下へ払って閉じる。`AnimatePresence` の中の、面の部品が呼ぶ。
 *
 * 面のどこからでも引ける。中身が上端まで戻っていないときと、文字を選んでいるときは、引かない。
 * 閉じる関数を呼んでも開いたままなら(保存の途中で断られたときなど)、面を元の位置へ戻す。
 *
 * @param pane 面の要素。
 * @param options `enabled` は、下へ払って閉じられる面か(画面いっぱいに広がっているか)。
 *   `stays` は、払っても閉じないか。閉じると消える書きかけがあるときに渡す。
 *   `onClose` は、面を閉じる関数。
 */
export function usePullDown(
  pane: RefObject<HTMLElement | null>,
  {
    enabled,
    stays,
    onClose,
  }: { enabled: boolean; stays: boolean; onClose: () => void },
): PullDown {
  const y = useMotionValue(0);
  const present = useIsPresent();
  const reduced = usePrefersReducedMotion();
  const [thrown, setThrown] = useState(false);

  const settle = useEffectEvent(() => {
    void animate(y, 0, reduced ? { duration: 0 } : SHEET_SPRING);
  });
  const follow = useEffectEvent((from: number, dy: number) => {
    y.set(from + pullOffset(dy, stays));
  });
  const release = useEffectEvent((velocity: number) => {
    if (stays || !completesPull(y.get(), velocity, window.innerHeight)) {
      settle();
      return;
    }
    setThrown(true);
    onClose();
  });

  useEffect(() => {
    if (!thrown) return;
    if (present) {
      // 閉じるのを断られたか、抜ける途中に開き直された。
      setThrown(false);
      settle();
      return;
    }
    // 面と一緒に、スマホのキーボードも下げる。面が外れるのを待つと、キーボードだけが後に残る。
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [thrown, present]);

  useEffect(() => {
    const element = pane.current;
    if (!enabled || !present || element === null) return;
    let start: { x: number; y: number; t: number } | undefined;
    // 引き始めたときの面のずれ。戻る途中の面をつかんだときに、跳ばないようにする。引いていなければ undefined。
    let from: number | undefined;
    let trail: { y: number; t: number }[] = [];

    const begin = (event: TouchEvent) => {
      // 2本目の指(拡大)が触れたら、やめる。
      if (from !== undefined) settle();
      from = undefined;
      trail = [];
      const touch = event.touches[0];
      start =
        touch === undefined ||
        event.touches.length > 1 ||
        isScrolledDown(event.target, element) ||
        hasSelection(event.target)
          ? undefined
          : { x: touch.clientX, y: touch.clientY, t: event.timeStamp };
    };
    // 引く動きか。向きがまだ決まらない間も、下へ向かっていれば、ブラウザが中身を流し始めないよう止めておく。
    // 流し始めた後では、もう止められないためである。
    const pulls = (event: TouchEvent, dx: number, dy: number, held: number) => {
      if (from !== undefined) return true;
      const axis = pullAxis(dx, dy, held);
      if (axis === "other" || !event.cancelable) {
        start = undefined;
        return false;
      }
      if (axis === "down") {
        y.stop();
        from = y.get();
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
      follow(from ?? 0, dy);
    };
    const end = (event: TouchEvent) => {
      const pulled = from !== undefined;
      const first = trail[0];
      const last = trail.at(-1);
      start = undefined;
      from = undefined;
      if (!pulled) return;
      if (event.type === "touchcancel") {
        settle();
        return;
      }
      release(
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
      // 引いている途中で、幅が広がったときなど。離しても知らせが届かないので、ここで戻す。
      if (from !== undefined) settle();
    };
  }, [pane, y, enabled, present]);

  return { y, enabled, leaving: thrown && !reduced };
}
