import { XIcon } from "lucide-react";
import { AnimatePresence, m, useDragControls } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useRef } from "react";

import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusOrMainHeading } from "@/client/lib/main-content";
import { EASE_OUT, SHEET_SPRING } from "@/client/lib/motion";

// 指を離したときに閉じる、引いた長さ(px)と、払った速さ(px/秒)。
const CLOSE_DISTANCE = 96;
const CLOSE_VELOCITY = 500;

/**
 * スマホの幅で、画面の下からせり上がる面。画面を離れずに、短い中身を見せる。
 *
 * つまみと見出しを下へ引くか、払うと閉じる。×、外側、Esc でも閉じる。
 * 引けるのは、つまみと見出しだけにする。中身を流す指と、取り合わないようにするためである。
 * 画面の端から少し離して浮かせる(iOS の、高さの足りる面と同じ)。中身が高ければ、面の中で流す。
 * 開いたときのフォーカスは、面そのものが受け取る。最初のリンクが、選ばれたように見えないようにするため。
 *
 * @param title 面の見出し。読み上げの名前になる。
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  // 開く前にフォーカスを持っていた要素。Radix は、`DialogTrigger` から開かない面のフォーカスを戻さないので、代わりに戻す。
  const opener = useRef<Element>(null);
  const dragControls = useDragControls();
  // 動きを減らす設定では、せり上げずに、不透明度だけで出し入れする。
  // 位置は、割合だけで書く。`calc()` にすると、motion が今の位置を数として読めず、指で引いても動かない。
  // 100% より大きくするのは、画面の下端との間の分である。
  const away = {
    y: "115%",
    opacity: usePrefersReducedMotion() ? 0 : 1,
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 閉じたときは、下がる動きを終えてから外す。 */}
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <m.div
                className="fixed inset-0 z-50 bg-black/50"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                opener.current = document.activeElement;
                content.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                // 面のリンクで画面を移ったときは、開いた要素がもうないので、移った先の見出しへ移る。
                focusOrMainHeading(opener.current);
              }}
            >
              <m.div
                ref={content}
                data-sheet
                className="fixed inset-x-2 bottom-[max(0.5rem,calc(env(safe-area-inset-bottom)-0.5rem))] z-50 mx-auto flex max-h-[85svh] max-w-lg flex-col rounded-[28px] border bg-popover text-popover-foreground shadow-2xl outline-none"
                initial={away}
                animate={{ y: 0, opacity: 1 }}
                exit={away}
                transition={SHEET_SPRING}
                drag="y"
                dragControls={dragControls}
                dragListener={false}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0.04, bottom: 1 }}
                onDragEnd={(_event, { offset, velocity }) => {
                  if (offset.y > CLOSE_DISTANCE || velocity.y > CLOSE_VELOCITY)
                    onOpenChange(false);
                }}
              >
                <div
                  className="relative shrink-0 cursor-grab touch-none pt-2.5 pb-1 select-none active:cursor-grabbing"
                  onPointerDown={(event) => dragControls.start(event)}
                >
                  <div
                    aria-hidden="true"
                    className="mx-auto h-[5px] w-9 rounded-full bg-muted-foreground/40"
                  />
                  <DialogTitle className="flex h-11 items-center justify-center px-14 text-[17px] font-semibold">
                    {title}
                  </DialogTitle>
                </div>
                {/* 引く所の外に置く。中に置くと、押した指が、引き始めと取り合う。 */}
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="閉じる"
                    className="absolute top-3.5 right-3 size-11 rounded-full text-muted-foreground"
                  >
                    <XIcon className="size-5" />
                  </Button>
                </DialogClose>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
                  {children}
                </div>
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}
