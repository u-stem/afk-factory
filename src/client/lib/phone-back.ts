import { MotionGlobalConfig } from "motion/react";

import {
  createSurfaceHistory,
  type Surface,
  type SurfaceHistory,
} from "@/client/lib/surface-history";

// 閉じた画面を描き始めてから、閉じる動きを止めておく長さ(ms)。面は、戻った知らせの中で閉じ始めるので、数フレームあれば足りる。
const SKIP_MOTION_MS = 100;

let surfaceHistory: SurfaceHistory | undefined;

// motion の動きと、Radix の部品に付けた CSS の動き(`index.css` の `data-closing-at-once`)を、しばらく止める。
function closeAtOnce(close: () => void): void {
  const { dataset } = document.documentElement;
  MotionGlobalConfig.skipAnimations = true;
  dataset.closingAtOnce = "";
  close();
  // 描き始めてから数える。遅い端末で、閉じ始める前に時間が過ぎないようにするため。
  requestAnimationFrame(() => {
    window.setTimeout(() => {
      MotionGlobalConfig.skipAnimations = false;
      delete dataset.closingAtOnce;
    }, SKIP_MOTION_MS);
  });
}

/** 「戻る」で面だけを閉じられるようにする(`createSurfaceHistory`)。ルーターより先に、1度だけ呼ぶ。 */
export function startSurfaceHistory(): void {
  // 開発中にファイルが差し替わると、もう一度呼ばれる。重ねて差し替えない。
  surfaceHistory ??= createSurfaceHistory(window, closeAtOnce);
}

/**
 * 開いた面を、履歴に載せる。
 *
 * @param goBack この面から1つ戻られたときに呼ぶ関数。
 * @returns 載せた面。閉じたら `remove` を呼ぶ。
 */
export function addSurface(goBack: () => void): Surface {
  if (surfaceHistory === undefined) {
    throw new Error(
      "startSurfaceHistory must be called before a surface opens",
    );
  }
  return surfaceHistory.add(goBack);
}
