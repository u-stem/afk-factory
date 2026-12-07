import { m } from "motion/react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { HEIGHT_REVEAL } from "@/client/lib/motion";

// 高さを動かさずに移す、1回の変わり方。
const INSTANT = { duration: 0 } as const;

// 頼んでから、すぐ移す高さの変化を待つ時間(ms)。この間に高さが変わらなければ、頼みを捨てる。
// 頼んだ後に高さの変わらなかった頼みが、後の関係のない変化まで動かさないようにするため。
const INSTANT_RESIZE_WINDOW_MS = 1000;

// 外の `HeightReveal` へ、次の高さの変化をすぐ移すよう頼む関数。外になければ何もしない。
const InstantResizeContext = createContext<() => void>(() => {});

/**
 * 外の `HeightReveal`(入れ子ならすべて)に、次に中身の高さが変わったときは動かさず、すぐ移すよう頼む関数を返す。
 *
 * 押したらすぐ行を出す操作(差分の広げる操作)が、高さの動きで遅れて見えないようにするため。操作の直前に呼ぶ。
 *
 * @returns 頼む関数。描画をまたいでも同じものを返す。
 */
export function useInstantResize(): () => void {
  return useContext(InstantResizeContext);
}

/**
 * 高さごと出入りし、中身の高さが変わったときも高さを動かす箱。`AnimatePresence` の中に置く。
 *
 * 文が替わって行の数が変わったときも、下のものを飛ばさずに動かすために使う(ファクトリーの知らせ、詳細の知らせの枠)。
 * 高さの "auto" は、替わる前と後の高さを motion が知らないので動かない。そのため、中身の高さを測り、その値へ動かす。
 * 最初に測った値は、入ってくる動きの終わりの値と同じなので、動いて見えない。
 * 中の要素が `useInstantResize` で頼んだら、次の高さの変化だけは動かさない。頼みは、少し経つと捨てる。
 * 高さが変わらないときは、描き直さない。
 * はみ出しは切るが、切る縁を箱の 4px 外にする。リンクのフォーカスの輪(3px)が、箱の端で切れないため。
 * 中身との間の余白は、中身の側に持たせる。外に持たせると、高さ 0 でも余白が残る。
 */
export function HeightReveal({ children }: { children: ReactNode }) {
  const requestOuter = useContext(InstantResizeContext);
  const contentRef = useRef<HTMLDivElement>(null);
  // すぐ移す頼みの期限(performance.now() の値)。頼みがなければ 0。
  const instantUntil = useRef(0);
  const lastHeight = useRef<number | undefined>(undefined);
  const [size, setSize] = useState<{
    readonly height: number | "auto";
    readonly instant: boolean;
  }>({ height: "auto", instant: false });
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null) return;
    const observer = new ResizeObserver(() => {
      const height = content.offsetHeight;
      if (height === lastHeight.current) return;
      lastHeight.current = height;
      const instant = performance.now() < instantUntil.current;
      instantUntil.current = 0;
      setSize({ height, instant });
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  const requestInstant = useCallback(() => {
    instantUntil.current = performance.now() + INSTANT_RESIZE_WINDOW_MS;
    requestOuter();
  }, [requestOuter]);
  return (
    <InstantResizeContext.Provider value={requestInstant}>
      <m.div
        className="overflow-clip [overflow-clip-margin:4px]"
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: size.height, opacity: 1 }}
        exit={{ height: 0, opacity: 0, transition: HEIGHT_REVEAL }}
        transition={size.instant ? INSTANT : HEIGHT_REVEAL}
      >
        <div ref={contentRef}>{children}</div>
      </m.div>
    </InstantResizeContext.Provider>
  );
}
