import { createLink } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const MotionLink = createLink(m.a);

/**
 * プロダクトのページの上の帯に置く「設定」。そのプロダクトの設定の画面へ移るリンクである。⌘ + クリックで新しいタブに開ける。
 *
 * 設定の画面から戻ったときは、このリンクがフォーカスを受ける(`data-arrival-focus`)。
 */
export function ProductSettingsLink({ productId }: { productId: string }) {
  const reduceMotion = usePrefersReducedMotion();
  const settingsPath = `/products/${productId}/settings`;
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className={cn("text-[13px]", MOTION_BUTTON_TRANSITION)}
    >
      <MotionLink
        to="/products/$id/settings"
        params={{ id: productId }}
        data-arrival-focus={settingsPath}
        {...tapMotion(reduceMotion)}
      >
        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" />
        設定
      </MotionLink>
    </Button>
  );
}
