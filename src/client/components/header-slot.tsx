import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";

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

// 左端の置き場は、空かどうかを `peer-empty/header-start` で後ろの兄弟に伝える(app-shell.tsx のスマホの開くボタン)。
const SLOT_CLASS: Record<HeaderSlotSide, string> = {
  start: "peer/header-start flex items-center",
  end: "ml-auto flex items-center",
};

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
 * @param side 左端(`start`)か右端(`end`)か。
 * @returns 置き場の要素。帯がまだ描かれていないか、`HeaderSlotProvider` の外なら null。
 */
export function useHeaderSlot(side: HeaderSlotSide): HTMLElement | null {
  return useContext(HeaderSlotContext)[side];
}
