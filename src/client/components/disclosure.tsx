import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 開閉の見出し。改善案の画面の根拠と畳んだ区画、定期の確認の画面の行が使う。
 *
 * 開閉の状態は持たない。呼ぶ側が持ち、`onToggle` で受ける。
 * 矢印は、開くと下を向く。動きを減らす設定では、回る動きは `MotionConfig` がすぐ終わらせる。
 * 見た目は、状況のタブの回と、狭い幅の目次の見出しに合わせる(`OutlineDisclosureView`)。
 *
 * @param props.label 見出しの文字。`aria-label` を渡さなければ、読み上げの名前にもなる。
 * @param props.open 開いているか。
 * @param props.bodyId 開く先の要素の `id`。`aria-controls` が指す。
 * @param props.onToggle 押したときに呼ぶ。
 * @param props.className 既定の見た目に足すクラス。行の名前を兼ねるときなどに渡す。
 * `aria-label` と `data-*` の属性は、ボタンへそのまま渡す。
 */
export function DisclosureButton({
  label,
  open,
  bodyId,
  onToggle,
  className,
  ...rest
}: {
  label: string;
  open: boolean;
  bodyId: string;
  onToggle: () => void;
  className?: string;
  "aria-label"?: string;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={bodyId}
      onClick={onToggle}
      {...rest}
      className={cn(
        "-ml-2 flex h-8 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
    >
      <m.span
        aria-hidden="true"
        className="inline-flex"
        initial={false}
        animate={{ rotate: open ? 90 : 0 }}
        transition={SIDEBAR_LABEL_TRANSITION}
      >
        <ChevronRightIcon className="size-4" />
      </m.span>
      {label}
    </button>
  );
}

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
