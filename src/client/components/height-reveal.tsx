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
 * 文が替わって行の数が変わったときも、下のものを飛ばさずに動かすために使う(サイドバーの状態の行、詳細の知らせの枠)。
 * 高さの "auto" は、替わる前と後の高さを motion が知らないので動かない。そのため、中身の高さを測り、その値へ動かす。
 * 最初に測った値は、入ってくる動きの終わりの値と同じなので、動いて見えない。
 * 中の要素が `useInstantResize` で頼んだら、次の高さの変化だけは動かさない。
 * はみ出しは切るが、切る縁を箱の 4px 外にする。リンクのフォーカスの輪(3px)が、箱の端で切れないため。
 * 中身との間の余白は、中身の側に持たせる。外に持たせると、高さ 0 でも余白が残る。
 */
export function HeightReveal({ children }: { children: ReactNode }) {
  const requestOuter = useContext(InstantResizeContext);
  const contentRef = useRef<HTMLDivElement>(null);
  const instantNext = useRef(false);
  const [size, setSize] = useState<{
    readonly height: number | "auto";
    readonly instant: boolean;
  }>({ height: "auto", instant: false });
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null) return;
    const observer = new ResizeObserver(() => {
      setSize({ height: content.offsetHeight, instant: instantNext.current });
      instantNext.current = false;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  const requestInstant = useCallback(() => {
    instantNext.current = true;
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
