import { useIsPresent } from "motion/react";
import type { ReactNode } from "react";

/**
 * 行の下の表示を包む箱。出ていく間の表示を、触れなくする。`AnimatePresence` の中の `HeightReveal` の中に置く。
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
