import { ArrowUpIcon, SquareIcon } from "lucide-react";
import type { Ref } from "react";

import { SwapIcon } from "@/client/components/swap-icon";
import { Button } from "@/client/components/ui/button";
import { Textarea } from "@/client/components/ui/textarea";
import { isSendKey } from "@/client/features/assistant/lib/keys";
import { ASSISTANT_QUESTION_MAX_LENGTH } from "@/shared/server-limits";

/**
 * 質問の入力欄と、送るボタン。答えている間は、同じボタンが「止める」になる。
 *
 * ボタンは、空のときも `disabled` にせず `aria-disabled` にする。押せなくすると、フォーカスが行き場を失うため。
 *
 * @param overUsage 利用の枠が、新しく着手しない使用率に達しているか。達していれば、1行で知らせる。
 */
export function Composer({
  ref,
  draft,
  onDraftChange,
  answering,
  onSubmit,
  onStop,
  overUsage,
}: {
  ref: Ref<HTMLTextAreaElement>;
  draft: string;
  onDraftChange: (draft: string) => void;
  answering: boolean;
  onSubmit: () => void;
  onStop: () => void;
  overUsage: boolean;
}) {
  const empty = draft.trim() === "";

  return (
    <div className="shrink-0 border-t p-3 max-md:relative max-md:z-10 max-md:border-t-0 max-md:px-4 max-md:pt-1.5 max-md:before:pointer-events-none max-md:before:absolute max-md:before:inset-x-0 max-md:before:bottom-full max-md:before:h-4 max-md:before:bg-linear-to-t max-md:before:from-background max-md:before:to-transparent max-md:pb-[max(0.75rem,calc(env(safe-area-inset-bottom)-var(--keyboard,0px)))]">
      <div className="flex items-end gap-2">
        <Textarea
          ref={ref}
          rows={1}
          aria-label="質問"
          placeholder="質問を入力"
          maxLength={ASSISTANT_QUESTION_MAX_LENGTH}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (!isSendKey(event)) return;
            event.preventDefault();
            onSubmit();
          }}
          className="max-h-32 min-h-9 resize-none py-1.5 max-md:min-h-11 max-md:rounded-[22px] max-md:px-4 max-md:py-2 max-md:focus-visible:ring-0"
        />
        <Button
          type="button"
          size="icon"
          aria-label={answering ? "止める" : "送る"}
          aria-disabled={(!answering && empty) || undefined}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:size-11 max-md:rounded-full"
          onClick={answering ? onStop : onSubmit}
        >
          <SwapIcon
            swapKey={answering ? "stop" : "send"}
            icon={answering ? SquareIcon : ArrowUpIcon}
          />
        </Button>
      </div>
      {overUsage && (
        <p className="pt-2 text-xs text-muted-foreground">
          利用の枠が、新しく着手しない使用率に達しています。
        </p>
      )}
    </div>
  );
}
