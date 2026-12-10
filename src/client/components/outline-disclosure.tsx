import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId, useState } from "react";

import { OutlineList, type OutlineProps } from "@/client/components/outline";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

/**
 * 狭い幅で、タブの下に置く、閉じた目次。押すと、同じ並びが開く。
 *
 * 初めは閉じている。右の欄がなく、本文の前に長い並びを置くと、読み始めが遅れるため。
 * 開閉は、実行のタブの回(`RunAttempts`)と同じ形で、矢印が回り、中身が高さごと出入りする。
 * 項目を押しても閉じない。閉じると、見出しまでの距離が、高さの動きの間に変わるため。
 */
export function OutlineDisclosure({ items, current, onSelect }: OutlineProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
        className="-ml-2 flex h-9 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
        <m.span
          aria-hidden="true"
          className="inline-flex"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-4" />
        </m.span>
        目次
      </button>
      {/* 閉じているときも、開くボタンが指す先(`aria-controls`)の要素は残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="body"
              // はみ出しは切るが、切る縁を外へ広げ、項目の焦点の輪を切らない。
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <nav aria-label="目次" className="pt-1">
                <OutlineList
                  items={items}
                  current={current}
                  onSelect={onSelect}
                />
              </nav>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
