import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";

import { cn } from "@/client/lib/utils";

/** 上の帯の置き場。`start` は左端(「戻る」)、`title` は間(見出しが隠れた後の題)、`end` は右端(画面への操作)。 */
type HeaderSlotSide = "start" | "title" | "end";

type SlotElements = Readonly<Record<HeaderSlotSide, HTMLElement | null>>;
type SlotRegisters = Readonly<
  Record<HeaderSlotSide, (element: HTMLElement | null) => void>
>;

// 置き場の要素と、それを知らせる関数を分けて配る。知らせる関数は変わらないので、帯の側が描き直されない。
const HeaderSlotContext = createContext<SlotElements>({
  start: null,
  title: null,
  end: null,
});
const RegisterHeaderSlotContext = createContext<SlotRegisters>({
  start: () => undefined,
  title: () => undefined,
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
  const [title, setTitle] = useState<HTMLElement | null>(null);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const elements = useMemo(() => ({ start, title, end }), [start, title, end]);
  const registers = useMemo(
    () => ({ start: setStart, title: setTitle, end: setEnd }),
    [],
  );

  return (
    <RegisterHeaderSlotContext value={registers}>
      <HeaderSlotContext value={elements}>{children}</HeaderSlotContext>
    </RegisterHeaderSlotContext>
  );
}

// 左端の置き場は、空かどうかを `peer-empty/header-start` で後ろの兄弟に伝える(app-shell.tsx のスマホの開くボタン)。
// 間の置き場は、残りの幅をすべて取り、中身がその幅に合わせて出すものを選べるよう、コンテナクエリの基準にする。
// 長い題が帯と本文を押し広げないよう、中身の幅は数えない(`@container`)。
const SLOT_CLASS: Record<HeaderSlotSide, string> = {
  start: "peer/header-start flex items-center",
  title: "@container min-w-0 flex-1",
  end: "ml-auto flex shrink-0 items-center",
};

/** 上の帯の高さ(px)。`HeaderBar` の `h-14` と同じ。 */
export const HEADER_HEIGHT_PX = 56;

/**
 * アプリの枠の上の帯。中に `HeaderSlot` を並べる。
 *
 * ふだんは、本文と一緒に流れる。`Page` の `barTitle` を持つ画面でだけ、画面の上に留まる(`data-pins-header`)。
 * 留まるときは、下を流れる本文が透けないよう、地を塗る。角は、本文の領域の角丸に合わせ、四角く塗りつぶさない。
 * 下の線は、見出しが隠れて題が出ている間だけ引く。開いたときは、見出しとひと続きに見せるため。
 */
export function HeaderBar({ children }: { children: ReactNode }) {
  return (
    <header
      className={cn(
        "relative flex h-14 shrink-0 items-center px-3 md:rounded-t-xl",
        "has-data-pins-header:sticky has-data-pins-header:top-0 has-data-pins-header:z-20 has-data-pins-header:bg-background",
        "after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border after:opacity-0 after:transition-opacity has-data-[pins-header=title]:after:opacity-100",
      )}
    >
      {children}
    </header>
  );
}

/**
 * 上の帯の置き場。左端には `Page` の `back` の「戻る」が、間には `barTitle` が、右端には `toolbar` の操作が描かれる。
 */
export function HeaderSlot({ side }: { side: HeaderSlotSide }) {
  const register = useContext(RegisterHeaderSlotContext)[side];
  return <div ref={register} className={SLOT_CLASS[side]} />;
}

/**
 * 上の帯の置き場の要素を返す。
 *
 * @param side 左端(`start`)、間(`title`)、右端(`end`)のどれか。
 * @returns 置き場の要素。帯がまだ描かれていないか、`HeaderSlotProvider` の外なら null。
 */
export function useHeaderSlot(side: HeaderSlotSide): HTMLElement | null {
  return useContext(HeaderSlotContext)[side];
}
