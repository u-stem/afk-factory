import type { FocusEvent } from "react";

import { isTabFocus } from "@/client/lib/tab-focus";

let lastKey: string | undefined;
let lastKeyAt = 0;

// モジュールを読み込んだときに 1 度だけ付ける。捕捉の段階で見るのは、
// 各要素の keydown が止められても、直前のキーを取り逃さないため。
document.addEventListener(
  "keydown",
  (event) => {
    lastKey = event.key;
    lastKeyAt = performance.now();
  },
  { capture: true },
);

// いま起きたフォーカスの移動が Tab キーによるものかを返す。`focus` イベントの処理の中で呼ぶ。
function focusedByTab(): boolean {
  return isTabFocus(lastKey, performance.now() - lastKeyAt);
}

/**
 * Tab キーによるフォーカスでなければ、ツールチップが開くのを止める。
 *
 * Radix の `TooltipTrigger` は、押している最中でなければ、どのフォーカスでも開く。
 * ダイアログを閉じて元の要素へフォーカスが戻っただけでも開き、フォーカスが外れるまで出たままになる。
 * Chrome は、文字入力の欄からスクリプトでフォーカスが移ったときも `:focus-visible` を true にする。
 * そのため、`:focus-visible` を見るだけでは止められない。
 * Radix は、利用側の `onFocus` が `preventDefault` すると自分の処理を飛ばす。
 *
 * @param event `TooltipTrigger` の `onFocus` に渡されるイベント。
 */
export function preventTooltipUnlessTab(event: FocusEvent<HTMLElement>): void {
  if (!focusedByTab()) event.preventDefault();
}
