import { ChevronLeftIcon, XIcon } from "lucide-react";
import { AnimatePresence, m, useDragControls } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useRef } from "react";

import { ArrivalGuard } from "@/client/components/arrival-guard";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { useBackCloses } from "@/client/hooks/use-back-closes";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  keyboardStyle,
  useVisualViewport,
} from "@/client/hooks/use-visual-viewport";
import { focusOrMainHeading } from "@/client/lib/main-content";
import { EASE_OUT, SHEET_EXIT, SHEET_SPRING } from "@/client/lib/motion";

// 指を離したときに閉じる、引いた長さ(px)と、払った速さ(px/秒)。
const CLOSE_DISTANCE = 96;
const CLOSE_VELOCITY = 500;

/**
 * 下から出る面の終わりに、縦に並べる操作。中のボタンを、幅いっぱいの、指で押せる大きさにする。
 *
 * 面が現れてすぐの押下は受け付けない(`ArrivalGuard`)。面を開くボタンも、画面の下のほうにあることが多いためである。
 */
export function SheetActions({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-2 px-3 pt-4 pb-1 [&_button]:h-12 [&_button]:w-full [&_button]:rounded-full [&_button]:text-base [&_button]:font-semibold">
      <ArrivalGuard>{children}</ArrivalGuard>
    </div>
  );
}

/**
 * スマホの幅で、画面の下からせり上がる面。画面を離れずに、短い中身を見せる。
 *
 * つまみと見出しを下へ引くか、払うと閉じる。×、外側、Esc でも閉じる。
 * 引けるのは、つまみと見出しだけにする。中身を流す指と、取り合わないようにするためである。
 * 画面の端から少し離して浮かせる(iOS の、高さの足りる面と同じ)。中身が高ければ、面の中で流す。
 * 開いたときのフォーカスは、面そのものが受け取る。最初のリンクが、選ばれたように見えないようにするため。
 *
 * 中身に入力欄があるときも使えるよう、スマホのキーボードが開いたら、その上へ上げる。
 *
 * @param title 面の見出し。読み上げの名前になる。
 * @param description 見出しの下に添える文。読み上げの説明にもなる。
 * @param role 面の役割。答えを求める確かめ(`ConfirmDialog`)では `alertdialog` にする。
 * @param step 面の中で、いくつ段を進めたか。進めていれば、見出しの左に「戻る」を置く。
 * @param onBack 面の中で、前の段へ戻る関数。「戻る」のボタンと、スマホの「戻る」の操作が呼ぶ。
 * @param onClosed 閉じる動きが終わったときに呼ぶ。フォーカスを移すのも、呼ばれた側に任せる。省くと、開く前の要素へ戻す。
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  role = "dialog",
  step = 0,
  onBack,
  onClosed,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  role?: "dialog" | "alertdialog";
  step?: number;
  onBack?: () => void;
  onClosed?: () => void;
  children: ReactNode;
}) {
  const viewport = useVisualViewport(open);
  // 面そのものの分は、`Dialog` が載せる。
  useBackCloses(open ? step : 0, () => onBack?.());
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
              role={role}
              // 説明がないときは、Radix が結ぶ先のない `aria-describedby` を付けないよう、外す。
              {...(description === undefined
                ? { "aria-describedby": undefined }
                : {})}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                opener.current = document.activeElement;
                content.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (onClosed !== undefined) {
                  onClosed();
                  return;
                }
                // 面のリンクで画面を移ったときは、開いた要素がもうないので、移った先の見出しへ移る。
                focusOrMainHeading(opener.current);
              }}
            >
              <m.div
                ref={content}
                data-sheet
                style={keyboardStyle(viewport)}
                className="fixed inset-x-2 bottom-[max(0.5rem,calc(env(safe-area-inset-bottom)-0.5rem),calc(var(--keyboard)+0.5rem))] z-50 mx-auto flex max-h-[min(85svh,calc(100dvh-var(--keyboard)-1rem))] max-w-lg flex-col rounded-[28px] border bg-popover text-popover-foreground shadow-2xl outline-none"
                initial={away}
                animate={{ y: 0, opacity: 1 }}
                exit={{ ...away, transition: SHEET_EXIT }}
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
                  {/* 長い見出しは、折り返して、面を高くする。 */}
                  <DialogTitle className="flex min-h-11 items-center justify-center px-14 py-2 text-center text-[17px]/6 font-semibold">
                    <span className="min-w-0 text-pretty">
                      <Phrases text={title} />
                    </span>
                  </DialogTitle>
                </div>
                {/* 引く所の外に置く。中に置くと、押した指が、引き始めと取り合う。 */}
                {step > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="戻る"
                    onClick={onBack}
                    className="absolute top-3.5 left-3 size-11 rounded-full text-muted-foreground"
                  >
                    <ChevronLeftIcon className="size-5" />
                  </Button>
                )}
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
                <div
                  data-sheet-body
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5"
                >
                  {description !== undefined && (
                    <DialogDescription className="px-3 pt-0.5 text-center text-note text-pretty">
                      <Phrases text={description} />
                    </DialogDescription>
                  )}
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
