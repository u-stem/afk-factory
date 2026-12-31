import { MaximizeIcon, XIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogTitle,
  DialogTrigger,
} from "@/client/components/ui/dialog";
import { isFocusLost } from "@/client/lib/main-content";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 画面のモックアップや、実装した画面の画像を、画面いっぱいに出すダイアログと、それを開くボタン。
 *
 * 開閉の動きは、入力のダイアログ(`FormDialog`)と揃える。狭い幅では、余白も角の丸みも付けない。
 *
 * @param props `trigger` は、開くボタンの文。`title` は、ダイアログの題。`children` は、題の下を埋める中身で、開いている間だけ描く。
 *   `takesFocus` は、「再読み込み」を押して読めたときに真にする。ボタンが消えて行き場を失ったフォーカスを、開くボタンが受ける。
 *   `onOpenChange` は、開いたときと閉じたときに呼ぶ。`className` は、開くボタンに足す。
 */
export function EnlargeDialog({
  trigger,
  title,
  takesFocus = false,
  onOpenChange,
  className,
  children,
}: {
  trigger: string;
  title: string;
  takesFocus?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (takesFocus && isFocusLost(document.activeElement)) {
      triggerRef.current?.focus();
    }
  }, [takesFocus]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="sm"
          className={cn("-my-1 -mr-2 text-muted-foreground", className)}
        >
          <MaximizeIcon className="size-3.5" />
          {trigger}
        </Button>
      </DialogTrigger>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <m.div
                className="fixed inset-0 z-50 bg-black/50"
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { duration: 0.2, ease: EASE_OUT },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.15, ease: EASE_OUT },
                }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
              aria-describedby={undefined}
            >
              <m.div
                className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-lg border bg-background shadow-lg outline-none max-sm:inset-0 max-sm:rounded-none max-sm:border-0 max-sm:pb-[env(safe-area-inset-bottom)]"
                initial={{ opacity: 0, y: 8 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { type: "spring", stiffness: 420, damping: 32 },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.12, ease: EASE_OUT },
                }}
              >
                <div className="flex items-center gap-3 border-b px-4 py-2">
                  <DialogTitle className="min-w-0 flex-1 text-sm font-medium">
                    {title}
                  </DialogTitle>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="閉じる"
                      className="-mr-2 shrink-0 text-muted-foreground"
                    >
                      <XIcon />
                    </Button>
                  </DialogClose>
                </div>
                {children}
              </m.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}
