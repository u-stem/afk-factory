import { useIsPresent } from "motion/react";
import type { ReactNode } from "react";

/**
 * 行の中や下の表示を包む箱。出ていく間の表示を、触れなくする。高さを動かす箱(`AnimatePresence` の中の `HeightReveal` か、`BelowFieldReveal`)の中に置く。
 *
 * 押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため(`isFocusLost`)。
 */
export function RowPresence({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return (
    <div aria-hidden={present ? undefined : true} inert={!present}>
      {children}
    </div>
  );
}
