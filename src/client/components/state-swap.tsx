import { m, PresenceContext } from "motion/react";
import { type ReactNode, useState } from "react";

import { SELECTION_FADE } from "@/client/lib/motion";

// 箱にできる要素。文の中に置くときは span、段落なら p にする。
const ELEMENTS = { div: m.div, span: m.span, p: m.p } as const;

// 入れ替わる表示の、現れ始めの値。最初に描いた表示は動かさず、表示が替わった後に入った表示だけを、不透明度 0 から始める。
// 一度替わった後は、最初の表示に戻ったときも動かす。
// 替わったことは描画の中で覚える。覚えた描画は React がすぐ描き直すので、替わった描画から不透明度 0 で始まる。
function useSwapFadeInitial(swapKey: string): { readonly opacity: 0 } | false {
  const [firstKey] = useState(swapKey);
  const [swapped, setSwapped] = useState(false);
  if (!swapped && swapKey !== firstKey) setSwapped(true);
  return swapped ? { opacity: 0 } : false;
}

/**
 * 状態が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる箱。`swapKey` が替わると、中身を作り直す。
 *
 * 最初に描いた表示は動かさない。箱と一緒に入ってきた表示も動かさない。箱の出入りは、外の `HeightReveal` などが動かす。
 * 替わった後に入った表示だけが、不透明度で現れる(`SELECTION_FADE`)。
 * 外の `AnimatePresence` の `initial={false}` には任せない。motion の `PresenceChild` は最初の描画の文脈を覚えたままにするので、
 * 最初からある箱の中で、後から key が替わって入った表示も、動かずに現れてしまうため。
 * そのため、中身を外の存在の文脈から外し(`PresenceContext` の null)、現れ始めの値をこの箱が決める。
 * 外の文脈から外すので、中で `useIsPresent` を使っても、外の箱が出ていくことは分からない。出ていく間の扱いは、この箱の外に置く。
 * `as` は箱の要素(既定は div)、`className` は箱の class である。
 * `onShown` は、替わった後に入った表示が現れ終わったときに呼ぶ。
 */
export function StateSwap({
  swapKey,
  as = "div",
  className,
  onShown,
  children,
}: {
  swapKey: string;
  as?: keyof typeof ELEMENTS;
  className?: string;
  onShown?: () => void;
  children: ReactNode;
}) {
  const initial = useSwapFadeInitial(swapKey);
  const Element = ELEMENTS[as];
  return (
    <PresenceContext.Provider value={null}>
      <Element
        key={swapKey}
        className={className}
        initial={initial}
        animate={{ opacity: 1 }}
        transition={SELECTION_FADE}
        onAnimationComplete={() => onShown?.()}
      >
        {children}
      </Element>
    </PresenceContext.Provider>
  );
}
