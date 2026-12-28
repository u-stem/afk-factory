import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";

import { cn } from "@/client/lib/utils";

/** 上の帯の置き場。`start` は左端(「戻る」)、`end` は右端(画面への操作)。 */
type HeaderSlotSide = "start" | "end";

type SlotElements = Readonly<Record<HeaderSlotSide, HTMLElement | null>>;
type SlotRegisters = Readonly<
  Record<HeaderSlotSide, (element: HTMLElement | null) => void>
>;

// 置き場の要素と、それを知らせる関数を分けて配る。知らせる関数は変わらないので、帯の側が描き直されない。
const HeaderSlotContext = createContext<SlotElements>({
  start: null,
  end: null,
});
const RegisterHeaderSlotContext = createContext<SlotRegisters>({
  start: () => undefined,
  end: () => undefined,
});

/**
 * 上の帯の置き場を、帯と画面に配る。アプリの枠が、帯と画面の両方を包むように置く。
 *
 * 置き場の要素は、帯が描かれたときに ref で知らされる。
 * ref はレイアウトの段階で呼ばれるので、そこで描き直しても、最初の描画と同じフレームに収まる。
 */
export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [start, setStart] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const elements = useMemo(() => ({ start, end }), [start, end]);
  const registers = useMemo(() => ({ start: setStart, end: setEnd }), []);

  return (
    <RegisterHeaderSlotContext value={registers}>
      <HeaderSlotContext value={elements}>{children}</HeaderSlotContext>
    </RegisterHeaderSlotContext>
  );
}

const SLOT_CLASS: Record<HeaderSlotSide, string> = {
  start: "flex items-center",
  end: "ml-auto flex shrink-0 items-center",
};

/**
 * アプリの枠の上の帯。中に `HeaderSlot` を並べる。
 *
 * ふだんは、本文と一緒に流れる。`Page` の `pinsHeader` を渡した画面でだけ、画面の上に留まる(`data-pins-header`)。
 * 留まる位置(`--header-top`)は、開いたときの位置と同じにする。上端まで動かしてから留めると、流し始めに帯ががくつくため。
 * 留まるときは、下を流れる本文が透けないよう、地を塗る。画面の倍率が端数だと、枠の線との境の行が、どちらの塗りでも埋まりきらずに透けるので、上へ2px はみ出す地(`before`)を重ねる。角は、本文の領域の角丸に合わせ、四角く塗りつぶさない。帯より上は `PinnedFrame` が覆う。
 * スマホの幅では、地も線も引かず、上から下へ地の色を薄くする。流れる本文が、時計と丸い操作の下で、溶けるように消える(iOS と同じ)。
 * 留まる帯の下の線は、本文を流している間だけ現れる(`header-edge`、index.css)。本文が帯の下で切れて見えるため。開いたときは、見出しとひと続きに見せるので、引かない。
 */
export function HeaderBar({ children }: { children: ReactNode }) {
  return (
    <header
      className={cn(
        "relative flex h-14 shrink-0 items-center px-3 md:rounded-t-xl",
        "has-data-pins-header:sticky has-data-pins-header:top-(--header-top) has-data-pins-header:z-20 has-data-pins-header:bg-background",
        "has-data-pins-header:before:absolute has-data-pins-header:before:inset-x-0 has-data-pins-header:before:-top-0.5 has-data-pins-header:before:-z-1 has-data-pins-header:before:h-4 has-data-pins-header:before:bg-background md:has-data-pins-header:before:rounded-t-xl",
        "max-md:has-data-pins-header:bg-transparent max-md:has-data-pins-header:before:-top-(--header-top) max-md:has-data-pins-header:before:h-[calc(var(--header-top)+4.5rem)] max-md:has-data-pins-header:before:bg-transparent max-md:has-data-pins-header:before:bg-linear-to-b max-md:has-data-pins-header:before:from-background max-md:has-data-pins-header:before:from-50% max-md:has-data-pins-header:before:to-transparent max-md:after:hidden",
        "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border after:opacity-0",
      )}
    >
      {children}
    </header>
  );
}

/**
 * 上の帯が留まる画面で、本文の領域の上の余白と、枠の上の角を、流しても同じ姿に保つ。本文の領域の先頭に置く。
 *
 * 帯より上へ流れた本文を、外側の地の色で隠し、枠の上の線と角丸を描く。置かないと、余白に本文が透け、枠の上が流れて消える。
 * 影を枠の外へ広げて塗り、上の余白と角の高さだけを見せるよう切る。角丸の外側も、一緒に塗れるため。枠の左右の影も隠すよう、左右へ少し広く塗る。
 * 角の外側には、枠の影(`shadow-sm`)も、角丸に沿って描き直す。描かないと、枠の左右の影が、角の丸みを無視して、まっすぐ上へ伸びて見える。
 * 影が下端で薄くならないよう、角より長く作って、角の少し下で切る。その下は、枠そのものの影につながる。
 * 線は、本文の地の色の上に、枠の線(`border-border/60`)を重ねて描く。線の色は半透明なので、下を流れる本文が透けないようにするため。
 * スマホの幅では、余白も角丸もないので、出さない。
 */
export function PinnedFrame() {
  return (
    <div
      aria-hidden
      data-pinned-frame
      className="pointer-events-none sticky top-(--header-top) z-30 hidden h-0 md:in-[:root:has([data-pins-header])]:block"
    >
      <div className="absolute -inset-x-px -top-px h-12 rounded-t-xl border border-b-0 border-background shadow-[0_1px_3px_0_rgb(0_0_0/0.1),0_1px_2px_-1px_rgb(0_0_0/0.1),0_0_0_3rem_var(--sidebar)] [clip-path:inset(-0.75rem_-4px_calc(100%-1.25rem))] before:absolute before:-inset-x-px before:-top-px before:bottom-0 before:rounded-t-xl before:border before:border-b-0 before:border-border/60" />
    </div>
  );
}

/**
 * 上の帯の置き場。左端には `Page` の `back` の「戻る」が、右端には `toolbar` の操作が描かれる。
 */
export function HeaderSlot({ side }: { side: HeaderSlotSide }) {
  const register = useContext(RegisterHeaderSlotContext)[side];
  return <div ref={register} className={SLOT_CLASS[side]} />;
}

/**
 * 上の帯の置き場の要素を返す。
 *
 * @param side 左端(`start`)か、右端(`end`)。
 * @returns 置き場の要素。帯がまだ描かれていないか、`HeaderSlotProvider` の外なら null。
 */
export function useHeaderSlot(side: HeaderSlotSide): HTMLElement | null {
  return useContext(HeaderSlotContext)[side];
}
