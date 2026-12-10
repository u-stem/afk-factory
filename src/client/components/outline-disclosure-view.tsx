import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { OutlineList, type OutlineProps } from "@/client/components/outline";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

export type OutlineDisclosureViewProps = OutlineProps & {
  /** 開いているか。 */
  readonly open: boolean;
  /** 開く先の要素の `id`。ボタンの `aria-controls` が指す。 */
  readonly bodyId: string;
  /** ボタンを押したときに呼ぶ。開閉の状態は、呼ぶ側が持つ。 */
  readonly onToggle: () => void;
};

/**
 * 狭い幅の目次の見た目。開閉の状態を持たない(`OutlineDisclosure` が持つ)。
 *
 * 開閉は、実行のタブの回(`RunAttempts`)と同じ形で、矢印が回り、中身が高さごと出入りする。
 * 閉じているときも、開くボタンが指す先(`aria-controls`)の要素は残す。
 */
export function OutlineDisclosureView({
  items,
  current,
  onSelect,
  open,
  bodyId,
  onToggle,
}: OutlineDisclosureViewProps) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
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
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="body"
              // はみ出しは切るが、切る縁を外へ広げ、項目の焦点の輪を切らない。
              // 左の余白(`-ml-3 pl-3`)は、印の線を置く場所である。切り取りの内側に持たせ、線を切らない。文字は、本文の左端にそろう。
              className="-ml-3 overflow-clip pl-3 [overflow-clip-margin:4px]"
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
