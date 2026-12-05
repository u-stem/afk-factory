import { m } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { HEIGHT_REVEAL } from "@/client/lib/motion";

/**
 * 高さごと出入りし、中身の高さが変わったときも高さを動かす箱。`AnimatePresence` の中に置く。
 *
 * 文が替わって行の数が変わったときも、下のものを飛ばさずに動かすために使う(サイドバーの状態の行、詳細の知らせの枠)。
 * 高さの "auto" は、替わる前と後の高さを motion が知らないので動かない。そのため、中身の高さを測り、その値へ動かす。
 * 最初に測った値は、入ってくる動きの終わりの値と同じなので、動いて見えない。
 * はみ出しは切るが、切る縁を箱の 4px 外にする。リンクのフォーカスの輪(3px)が、箱の端で切れないため。
 * 中身との間の余白は、中身の側に持たせる。外に持たせると、高さ 0 でも余白が残る。
 */
export function HeightReveal({ children }: { children: ReactNode }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null) return;
    const observer = new ResizeObserver(() => setHeight(content.offsetHeight));
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return (
    <m.div
      className="overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height, opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
    >
      <div ref={contentRef}>{children}</div>
    </m.div>
  );
}
