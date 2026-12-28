import { XIcon } from "lucide-react";
import { m, useIsPresent } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  useVisualViewport,
  visibleRangeStyle,
} from "@/client/hooks/use-visual-viewport";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { FULL_SCREEN, FULL_SCREEN_RANGE } from "@/client/lib/full-screen";
import { isComposing } from "@/client/lib/keyboard";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * スマホの幅の、アシスタントの枠。画面のすべてを使う。
 *
 * 下の画面は見えないので、触れられず、読み上げにも出ないようにする(modal)。
 * 開け閉めの動きは、ほかの、画面のすべてを覆うダイアログ(`FormDialog`)と揃える。
 * 開いたときのフォーカスは、中身(`AssistantContents`)が入力欄へ移す。
 *
 * @param onClosed 閉じる動きが終わったときに呼ぶ。フォーカスは、呼ばれた側が戻す。
 * @param clear 上の帯の右に置く「会話を消す」。会話がなければ null。
 */
export function AssistantScreen({
  id,
  title,
  onDismiss,
  onClosed,
  onClick,
  clear,
  children,
}: {
  id: string;
  title: string;
  onDismiss: () => void;
  onClosed: () => void;
  onClick: ComponentProps<"div">["onClick"];
  clear: ReactNode;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const viewport = useVisualViewport(present);
  return (
    <Dialog
      open={present}
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
    >
      <DialogPrimitive.Portal forceMount>
        {/* 見せるためではなく、下の画面を流れないようにするために置く。 */}
        <DialogPrimitive.Overlay forceMount className="fixed inset-0 z-50" />
        <DialogPrimitive.Content
          forceMount
          asChild
          id={id}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onClosed();
          }}
          onEscapeKeyDown={(event) => {
            // 変換を取り消す Esc で、閉じない。
            if (isComposing(event)) event.preventDefault();
          }}
          // 外にあるのは、上に重なるトーストだけである。押しても閉じない。
          onInteractOutside={(event) => event.preventDefault()}
          onClick={onClick}
        >
          <m.div
            style={visibleRangeStyle(viewport)}
            className={FULL_SCREEN}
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
            <div className={cn("flex flex-col", FULL_SCREEN_RANGE)}>
              {/* 帯の下で会話が切れて見えないよう、下へ向かって地の色に溶かす。 */}
              <div className="relative z-10 grid shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4 pt-3 pb-1.5 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:-z-10 after:h-4 after:bg-linear-to-b after:from-background after:to-transparent">
                <DialogClose asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="閉じる"
                    className={cn("justify-self-start", ROUND_ON_PHONE)}
                  >
                    <XIcon className="size-5" />
                  </Button>
                </DialogClose>
                <DialogTitle className="text-[17px] font-semibold">
                  {title}
                </DialogTitle>
                <div className="justify-self-end">{clear}</div>
              </div>
              {children}
            </div>
          </m.div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </Dialog>
  );
}
