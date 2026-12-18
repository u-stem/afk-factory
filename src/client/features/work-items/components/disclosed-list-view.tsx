import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

/** 開くボタンに書く名前。開閉は、矢印の向きと `aria-expanded` が伝えるので、文は替えない。 */
export const DISCLOSED_LIST_LABEL = "パスの一覧";

/**
 * 開閉の状態を持たない見た目。開閉の状態は、呼ぶ側が持つ(`DisclosedList`、`disclosed-list.tsx`)。
 *
 * 先頭の行に、先頭の文(`lead`)と、一覧を開くボタンを並べる。開くと、中身が高さごと出入りする。
 * 開閉の見た目と動きは、目次(`OutlineDisclosureView`)と、状況のタブの回と同じである。矢印は、開くと下を向く。
 * ボタンが指す先(`aria-controls`)の要素は、閉じている間も残す。
 */
export function DisclosedListView({
  lead,
  open,
  bodyId,
  labelId,
  onToggle,
  children,
}: {
  /** 先頭の行に出す文。件数など。 */
  lead: ReactNode;
  open: boolean;
  /** 開く先の要素の `id`。ボタンの `aria-controls` が指す。 */
  bodyId: string;
  /** 何の一覧かを言う要素(行の見出し、理由の文)の `id`。ボタンの名前に足す。 */
  labelId: string;
  onToggle: () => void;
  /** 開いたときに出す一覧。 */
  children: ReactNode;
}) {
  const buttonId = `${bodyId}-button`;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
        {lead}
        <button
          type="button"
          id={buttonId}
          // 名前は、何の一覧かを言う要素の文字と、ボタン自身の文字をつなぐ。見える文字は「パスの一覧」のままで、読み上げが、どの一覧かを聞き分けられる。
          aria-labelledby={`${labelId} ${buttonId}`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="inline-flex h-6 items-center gap-0.5 rounded-md px-1 text-xs text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
          <m.span
            aria-hidden="true"
            className="inline-flex"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-3.5" />
          </m.span>
          {DISCLOSED_LIST_LABEL}
        </button>
      </div>
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="body"
              // はみ出しは切るが、切る縁を外へ広げ、パスの折り返しの枠を切らない。
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <div className="pt-1">{children}</div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
