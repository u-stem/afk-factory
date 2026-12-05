import { m } from "motion/react";
import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * プロダクトの設定の画面の「プロダクトの削除」の節。消すと何が起きるかの一文と、「削除」を置く。
 *
 * 「削除」を押すと `onDelete` を呼ぶ。属する作業項目があれば確認のダイアログを開き、なければすぐ消す(`useProductActions`)。
 * 確認のダイアログを閉じたときは、フォーカスが「削除」へ戻る(ダイアログが、開く前の要素を覚えている)。
 */
export function DeleteProductSection({ onDelete }: { onDelete: () => void }) {
  const headingId = useId();
  const reduceMotion = usePrefersReducedMotion();

  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、設定の画面(/settings)の節と同じ形(控えめな名前と区切り線)にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        プロダクトの削除
      </h2>
      <div className="border-t border-border pt-6">
        {/* 確認のダイアログの文(「N 件の作業項目が未定になります。」)を、数を除いて言い換える。 */}
        <p className="text-sm text-pretty text-muted-foreground">
          <Phrases text="削除すると、このプロダクトの作業項目は未定になります。" />
        </p>
        <div className="mt-4">
          {/* 色は、確認のダイアログの「削除」と同じ、止める操作の色(destructive)にする。 */}
          <Button
            asChild
            variant="destructive"
            className={MOTION_BUTTON_TRANSITION}
          >
            <m.button
              type="button"
              onClick={onDelete}
              {...tapMotion(reduceMotion)}
            >
              削除
            </m.button>
          </Button>
        </div>
      </div>
    </section>
  );
}
