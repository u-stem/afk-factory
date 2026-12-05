import { tooltipOpenBlocked } from "@/client/lib/tooltip-open";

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

/**
 * ツールチップを開かせないイベントなら、Radix がツールチップを開くのを止める。
 *
 * 開かせるかは `tooltipOpenBlocked` が決める。直前のキーは、ここで見張っている値を使う。
 * Radix の `TooltipTrigger` は、利用側の `onPointerMove` と `onFocus` が `preventDefault` すると、自分の処理を飛ばす。
 * フォーカスは、Tab で移ったときだけ開かせる。Chrome は、文字入力の欄からスクリプトでフォーカスが移ったときも
 * `:focus-visible` を true にするので、`:focus-visible` を見るだけでは止められないため。
 *
 * @param event `TooltipTrigger` の `onPointerMove` か `onFocus` に渡されるイベント。
 * @param enabled 今、ツールチップを出す状態か。
 * @param cause イベントの種類。`onPointerMove` なら `pointer`、`onFocus` なら `focus`。
 * @returns 止めたなら true。
 */
export function preventTooltipOpen(
  event: { preventDefault(): void },
  enabled: boolean,
  cause: "pointer" | "focus",
): boolean {
  const blocked = tooltipOpenBlocked({
    enabled,
    cause,
    lastKey,
    elapsedMs: performance.now() - lastKeyAt,
  });
  if (blocked) event.preventDefault();
  return blocked;
}
