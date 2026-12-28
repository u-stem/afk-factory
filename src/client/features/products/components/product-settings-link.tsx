import { createLink } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const MotionLink = createLink(m.a);

/**
 * プロダクトのページの上の帯に置く「プロダクトの設定」。アプリの「設定」と見分けるため、名前に「プロダクト」を付ける。そのプロダクトの設定の画面へ移るリンクである。⌘ + クリックで新しいタブに開ける。
 *
 * 設定の画面から戻ったときは、このリンクがフォーカスを受ける(`data-arrival-focus`)。
 */
export function ProductSettingsLink({ productId }: { productId: string }) {
  const reduceMotion = usePrefersReducedMotion();
  const settingsPath = `/products/${productId}/settings`;
  return (
    // スマホの幅では、帯のほかのボタンと同じく、丸い面にアイコンだけを置く。
    // 名前は sr-only の文字で保ち、aria-label は重ねない。
    <Button
      asChild
      variant="ghost"
      size="sm"
      className={cn("text-[13px]", ROUND_ON_PHONE, MOTION_BUTTON_TRANSITION)}
    >
      <MotionLink
        to="/products/$id/settings"
        params={{ id: productId }}
        data-arrival-focus={settingsPath}
        {...tapMotion(reduceMotion)}
      >
        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground max-md:size-5 max-md:text-foreground" />
        <span className="max-md:sr-only">プロダクトの設定</span>
      </MotionLink>
    </Button>
  );
}
