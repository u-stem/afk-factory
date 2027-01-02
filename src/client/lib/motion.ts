import type { Transition } from "motion/react";

/** 動きの終わりをゆっくりにする曲線。動きの曲線の既定にする。CSS の `cubic-bezier(0.22, 1, 0.36, 1)` と同じ。 */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

// 押している間の、押し込まれる反応。ボタンとサイドバーの項目にそろえて使う。
const TAP = { scale: 0.96 } as const;

/**
 * 押している間の反応を付ける props。`{...tapMotion(reduce)}` の形で、motion の要素に渡す。
 *
 * 動きを減らす設定では付けない。motion は大きさの動きをすぐ終わりの値へ移すので、押すたびに一瞬で縮んで見えるため。
 *
 * @param reduce 動きを減らす設定か。
 * @returns `whileTap` を持つ props。動きを減らす設定では空。
 */
export function tapMotion(reduce: boolean): { whileTap?: typeof TAP } {
  return reduce ? {} : { whileTap: TAP };
}

/** motion で動かすボタンの CSS の transition。理由は docs/development/frontend.md の「動きの道具」にある。 */
export const MOTION_BUTTON_TRANSITION =
  "transition-[color,background-color,box-shadow]";

/**
 * サイドバーの開閉で、項目の文字が現れたり消えたりする動き。「サイドバーを閉じる」の出入りにも使う。
 */
export const SIDEBAR_LABEL_TRANSITION: Transition = {
  duration: 0.2,
  ease: EASE_OUT,
};

/** スマホの下の帯が、縮む動きと元に戻る動き。帯と一緒に下がる操作にも使う。CSS の `transition` の長さと曲線で、`SELECTION_SLIDE` と同じ。 */
export const BAR_SHRINK_MOTION =
  "duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]";

/** 選ばれたことを示す地が、現れたり消えたりする動き。小さな要素の出入りや、ボタンの中身の入れ替わりにも使う。 */
export const SELECTION_FADE: Transition = { duration: 0.15, ease: EASE_OUT };

/** 選ばれたことを示す印が、選んだものへ滑って移る動き。要素の位置が移る動き(`layout`)にも使う。 */
export const SELECTION_SLIDE: Transition = { duration: 0.4, ease: EASE_OUT };

/**
 * 一覧の行が、高さ 0 から伸びて入る動きと、縮んで出る動き。
 *
 * タスクの一覧の行、`RowList` の行(リポジトリの一覧)、サイドバーのプロダクトの項目、状況のタブの回、作業ログのタブの行で使う。
 * 動きを減らす設定では、高さはすぐ変わり、不透明度だけが動く(`MotionConfig` の扱い)。
 */
export const ROW_PRESENCE: Transition = { duration: 0.3, ease: EASE_OUT };

/** 入ったばかりの行の淡い地が、入り終えた後に消えていく動き。タスクの一覧の行と、`RowList` の行で使う。 */
export const ROW_HIGHLIGHT_FADE: Transition = {
  delay: 0.3,
  duration: 1.2,
  ease: EASE_OUT,
};

/** 欄の下の文が、高さごと現れたり畳まれたりする動き。欄のエラー(`FieldError`)、欄の下の添え書き(`FieldHint`)、ダイアログの下端の知らせの行、確かめのダイアログの並びの行の足し消しで使う。 */
export const HEIGHT_REVEAL: Transition = { duration: 0.2, ease: EASE_OUT };

/** アイコンが回りながら入れ替わる動き。「自動進行」とアシスタントのボタンで使う(`SwapIcon`)。 */
export const ICON_SPRING: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 22,
};

/** チェックの印が弾んで現れる動き。 */
export const CHECK_SPRING: Transition = {
  type: "spring",
  stiffness: 500,
  damping: 24,
};

/** 下からせり上がる面(`BottomSheet`)の動き。iOS の面に合わせ、行き過ぎずに収まるばねにする。 */
export const SHEET_SPRING: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 42,
};

/** 下から出る面が下がる動き。見えなくなったら終える。終わるまで、後ろの画面を押せないためである。 */
export const SHEET_EXIT: Transition = {
  ...SHEET_SPRING,
  restDelta: 1,
  restSpeed: 100,
};
