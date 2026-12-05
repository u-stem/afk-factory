/** 色を切り替える間だけ `<html>` に付ける属性。`index.css` がこの間の `transition` を止める。 */
export const COLOR_SWITCHING_ATTRIBUTE = "data-color-switching";

/**
 * `update` の間だけ全要素の `transition` を止め、色を 1 フレームで切り替える。
 * `transition-colors` の要素が 150 ms かけて色を変えると、新旧の色が混ざって見えるため。
 *
 * @param update 色を切り替える処理。この中で DOM と、色に関わる React の状態を更新する。
 */
export function withoutTransitions(update: () => void) {
  const root = document.documentElement;
  root.setAttribute(COLOR_SWITCHING_ATTRIBUTE, "");
  try {
    update();
    // 新しい色を、transition なしの状態で計算させ切る。
    // 属性を外した後に初めて計算されると、その時点から transition が始まってしまう。
    root.getBoundingClientRect();
  } finally {
    root.removeAttribute(COLOR_SWITCHING_ATTRIBUTE);
  }
}
