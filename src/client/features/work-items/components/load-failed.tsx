import { RotateCwIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 録画や画面のモックアップを読めなかったときに、代わりに出す枠。形は「ワークフローの変更」の読めなかった枠と揃える。
 *
 * @param props `text` は、読めなかったことを言う文。`reloading` は、読み直している途中か。`onReload` は、「再読み込み」を押したときに呼ぶ。`children` は、「再読み込み」の後に並べるボタン。`textId` は、`children` のボタンから文を指すための、文の ID。
 */
export function LoadFailed({
  text,
  textId,
  reloading,
  onReload,
  children,
}: {
  text: string;
  textId?: string;
  reloading: boolean;
  onReload: () => void;
  children?: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const pending = usePendingDelay(reloading);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border px-4 py-3 text-sm">
      <p
        id={textId}
        className="min-w-0 flex-1 text-pretty text-muted-foreground max-sm:basis-full"
      >
        <WrappedText text={text} />
      </p>
      <Button
        asChild
        variant="outline"
        size="sm"
        className={cn("relative", MOTION_BUTTON_TRANSITION)}
      >
        <m.button
          type="button"
          onClick={reloading ? undefined : onReload}
          aria-describedby={textId}
          aria-busy={reloading || undefined}
          {...tapMotion(reduceMotion)}
        >
          <PendingLabel pending={pending} pendingText="読み込み中">
            <RotateCwIcon className="size-3.5 text-muted-foreground" />
            再読み込み
          </PendingLabel>
        </m.button>
      </Button>
      {children}
    </div>
  );
}
