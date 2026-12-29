import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { HEIGHT_REVEAL } from "@/client/lib/motion";

/**
 * 開閉の見出しが開く先。高さごと出入りする。
 *
 * 閉じているときも、見出しが指す先(`aria-controls`)の要素は残す。
 * 開いたときと読み直したときは、元から開いている中身を動かさない(`initial={false}`)。
 * はみ出しは切るが、切る縁を外へ広げ、リンクとボタンの焦点の輪を切らない。
 *
 * @param props.bodyId 見出しの `aria-controls` が指す `id`。
 * @param props.show 開いているか。
 */
export function DisclosureBody({
  bodyId,
  show,
  children,
}: {
  bodyId: string;
  show: boolean;
  children: ReactNode;
}) {
  return (
    <div id={bodyId}>
      <AnimatePresence initial={false}>
        {show && (
          <m.div
            key="body"
            className="overflow-clip [overflow-clip-margin:4px]"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={HEIGHT_REVEAL}
          >
            {children}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
