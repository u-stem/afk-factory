import { createContext, type ReactNode, useContext, useState } from "react";

// 置き場の要素と、それを知らせる関数を分けて配る。知らせる関数は変わらないので、帯の側が描き直されない。
const HeaderSlotContext = createContext<HTMLElement | null>(null);
const RegisterHeaderSlotContext = createContext<
  (element: HTMLElement | null) => void
>(() => undefined);

/**
 * 上の帯の置き場を、帯と画面に配る。アプリの枠が、帯と画面の両方を包むように置く。
 *
 * 置き場の要素は、帯が描かれたときに ref で知らされる。
 * ref はレイアウトの段階で呼ばれるので、そこで描き直しても、最初の描画と同じフレームに収まる。
 */
export function HeaderSlotProvider({ children }: { children: ReactNode }) {
  const [element, setElement] = useState<HTMLElement | null>(null);

  return (
    <RegisterHeaderSlotContext value={setElement}>
      <HeaderSlotContext value={element}>{children}</HeaderSlotContext>
    </RegisterHeaderSlotContext>
  );
}

/** 上の帯の右端の置き場。画面が `Page` の `toolbar` で渡した操作が、ここに描かれる。 */
export function HeaderSlot() {
  const register = useContext(RegisterHeaderSlotContext);
  return <div ref={register} className="ml-auto flex items-center" />;
}

/**
 * 上の帯の置き場の要素を返す。
 *
 * @returns 置き場の要素。帯がまだ描かれていないか、`HeaderSlotProvider` の外なら null。
 */
export function useHeaderSlot(): HTMLElement | null {
  return useContext(HeaderSlotContext);
}
