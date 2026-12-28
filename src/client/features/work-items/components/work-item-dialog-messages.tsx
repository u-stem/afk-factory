import { CircleCheckIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { FooterMessageRow, FormAlert } from "@/client/components/form-feedback";
import { QuotedText } from "@/client/components/quoted-text";
import { addedMessage } from "@/client/features/work-items/lib/add-form";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";
import { CHECK_SPRING, EASE_OUT } from "@/client/lib/motion";

/**
 * 追加と編集のダイアログの下端に出す、足したことの知らせと、欄に結べないエラー。
 *
 * @param className 置く行に合わせて足すクラス。
 */
export function WorkItemDialogMessages({
  controls: { notice, formError, failures },
  className,
}: {
  controls: WorkItemDialogControls;
  className?: string;
}) {
  return (
    <FooterMessageRow visible={notice !== undefined || formError !== undefined}>
      <div className={className}>
        {/* 読み上げに伝える領域は、知らせる前から置いておく。畳んでいても外さない。 */}
        <p role="status" className="text-muted-foreground">
          {/* 知らせが続けて替わるときは、前の文が消えてから新しい文を出す。並んで見える間に、位置が飛ぶのを防ぐ。 */}
          <AnimatePresence initial={false} mode="wait">
            {notice !== undefined && (
              <m.span
                key={notice.id}
                className="flex items-center gap-1.5"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
              >
                <m.span
                  className="inline-flex shrink-0"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={CHECK_SPRING}
                >
                  <CircleCheckIcon className="size-4 text-primary-text" />
                </m.span>
                <span className="min-w-0 flex-1">
                  <QuotedText message={addedMessage(notice.title)} />
                </span>
              </m.span>
            )}
          </AnimatePresence>
        </p>
        <FormAlert message={formError} failures={failures} />
      </div>
    </FooterMessageRow>
  );
}
