import { useRouter } from "@tanstack/react-router";
import { RotateCwIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * ファクトリーの状態を一度も読めなかったときの、設定のページの表示。押すと読み直す。
 *
 * @param message 読めなかったことを伝える文。どのページかが分かる言い方にする。
 */
export function SettingsLoadFailed({ message }: { message: string }) {
  const router = useRouter();
  const reduceMotion = usePrefersReducedMotion();
  // 読めたら、押したボタンは欄に替わって消えるので、行き場を失ったフォーカスを見出しへ移す。
  const retry = () => {
    void router
      .invalidate()
      .catch(() => undefined)
      .then(focusMainHeadingIfLost);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="text-sm text-muted-foreground">
        <WrappedText text={message} />
      </p>
      <Button
        variant="outline"
        size="sm"
        asChild
        className={MOTION_BUTTON_TRANSITION}
      >
        <m.button type="button" onClick={retry} {...tapMotion(reduceMotion)}>
          <RotateCwIcon aria-hidden="true" />
          再読み込み
        </m.button>
      </Button>
    </div>
  );
}
