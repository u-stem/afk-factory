import {
  animate,
  type MotionValue,
  useIsPresent,
  useMotionValue,
} from "motion/react";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { SHEET_SPRING } from "@/client/lib/motion";
import { completesPull, pullOffset } from "@/client/lib/pull-down";
import { watchPull } from "@/client/lib/watch-pull";

/** 下へ引く動きの、今の様子。`PullDownBackdrop` と `PullDownPane` に渡す。 */
export type PullDown = {
  /** 面の、下へのずれ。 */
  readonly y: MotionValue<number>;
  /** 下へ払って閉じられる面か。 */
  readonly enabled: boolean;
  /** 払って閉じ、下へ抜けている途中か。動きを減らす設定では、抜けずに消えるので、いつも偽である。 */
  readonly leaving: boolean;
};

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
    // 引き始めたときの面のずれ。戻る途中の面をつかんだときに、跳ばないようにする。
    let from = 0;
    return watchPull(element, {
      starts: () => true,
      onStart: () => {
        y.stop();
        from = y.get();
      },
      onMove: (dy) => follow(from, dy),
      onEnd: (velocity) => {
        if (velocity === null) settle();
        else release(velocity);
      },
    });
  }, [pane, y, enabled, present]);

  return { y, enabled, leaving: thrown && !reduced };
}
