import { XIcon } from "lucide-react";
import { useIsPresent } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ComponentProps, type ReactNode, useRef } from "react";

import { PullDownBackdrop, PullDownPane } from "@/client/components/pull-down";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { usePullDown } from "@/client/hooks/use-pull-down";
import {
  useVisualViewport,
  visibleRangeStyle,
} from "@/client/hooks/use-visual-viewport";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { FULL_SCREEN, FULL_SCREEN_RANGE } from "@/client/lib/full-screen";
import { isComposing } from "@/client/lib/keyboard";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

type AssistantScreenProps = {
  id: string;
  title: string;
  onDismiss: () => void;
  onClosed: () => void;
  onClick: ComponentProps<"div">["onClick"];
  clear: ReactNode;
  children: ReactNode;
};

// 枠と中身。`Portal` の中に置く(理由は `FormDialog` の `FormSurface` と同じ)。
function AssistantSurface({
  id,
  title,
  onDismiss,
  onClosed,
  onClick,
  clear,
  children,
}: AssistantScreenProps) {
  const viewport = useVisualViewport(useIsPresent());
  const pane = useRef<HTMLDivElement>(null);
  const pull = usePullDown(pane, {
    enabled: true,
    // 会話も、打ちかけの質問も、閉じても残る。
    stays: false,
    onClose: onDismiss,
  });
  return (
    <>
      <PullDownBackdrop pull={pull} />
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
        <PullDownPane
          ref={pane}
          pull={pull}
          style={visibleRangeStyle(viewport)}
          className={FULL_SCREEN}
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
        </PullDownPane>
      </DialogPrimitive.Content>
    </>
  );
}

/**
 * スマホの幅の、アシスタントの枠。画面のすべてを使う。
 *
 * 下の画面は見えないので、触れられず、読み上げにも出ないようにする(modal)。
 * 開け閉めの動きと、下へ払って閉じる動きは、ほかの、画面のすべてを覆うダイアログ(`FormDialog`)と揃える。
 * 開いたときのフォーカスは、中身(`AssistantContents`)が入力欄へ移す。
 *
 * @param onClosed 閉じる動きが終わったときに呼ぶ。フォーカスは、呼ばれた側が戻す。
 * @param clear 上の帯の右に置く「会話を消す」。会話がなければ null。
 */
export function AssistantScreen(props: AssistantScreenProps) {
  return (
    <Dialog
      open={useIsPresent()}
      onOpenChange={(next) => {
        if (!next) props.onDismiss();
      }}
    >
      <DialogPrimitive.Portal forceMount>
        <AssistantSurface {...props} />
      </DialogPrimitive.Portal>
    </Dialog>
  );
}
