import type { Transition } from "motion/react";

/** 動きの終わりをゆっくりにする曲線。CSS の `cubic-bezier(0.22, 1, 0.36, 1)` と同じ。 */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/** 押している間の、押し込まれる反応。ボタンとサイドバーの項目にそろえて使う。 */
export const TAP = { scale: 0.96 } as const;

/** 選ばれたことを示す地が、現れたり消えたりする動き。 */
export const SELECTION_FADE: Transition = { duration: 0.15, ease: EASE_OUT };

/** 選ばれたことを示す印が、選んだものへ滑って移る動き。 */
export const SELECTION_SLIDE: Transition = { duration: 0.4, ease: EASE_OUT };

/** チェックの印が弾んで現れる動き。 */
export const CHECK_SPRING: Transition = {
  type: "spring",
  stiffness: 500,
  damping: 24,
};
