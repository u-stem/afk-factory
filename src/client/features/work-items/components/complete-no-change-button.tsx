import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { INPUT_REQUEST_TEXTS } from "@/shared/input-request-text";

/**
 * 入力待ちのカードの、「変更不要で完了にする」ボタン。「続ける」の左に置く。
 *
 * 進める操作は「続ける」なので、ふだんは枠線だけの見た目にする(`outline`)。GitHub の Issue のコメント欄の、「Close issue」と「Comment」の並びと同じ考え方である。
 * 要点が「もう済んでいる」と言うときは、こちらが進める操作になるので、塗りにする(`primary`)。
 * どちらかの操作を送っている間は、押せない見た目と読み上げ(`aria-disabled`)にする。フォーカスは受けたまま残す。
 * このボタンを押して送っている間は、`aria-busy` も付け、少し続いたら、文字の代わりに回る印を出す(`PendingLabel`)。
 * 確認のダイアログは出さない。完了にした結果は、タスクの状態と、知らせの帯の文が伝える。
 *
 * @param busy 「続ける」と、このボタンのどちらかを送っている途中か。
 * @param completing このボタンの操作を送っている途中か。
 * @param pending 送っている途中が少し続いたか。
 * @param primary 塗りのボタンにするか。
 * @param onComplete 押したときに呼ぶ。送っている途中は呼ばない。
 */
export function CompleteNoChangeButton({
  busy,
  completing,
  pending,
  primary,
  onComplete,
}: {
  busy: boolean;
  completing: boolean;
  pending: boolean;
  primary: boolean;
  onComplete: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      asChild
      variant={primary ? "default" : "outline"}
      className={cn(
        // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
        "relative shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
        primary
          ? "aria-disabled:hover:bg-primary"
          : "aria-disabled:hover:bg-background dark:aria-disabled:hover:bg-input/30",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="button"
        {...(busy ? {} : tapMotion(reduceMotion))}
        onClick={() => {
          if (!busy) onComplete();
        }}
        aria-busy={completing || undefined}
        aria-disabled={busy || undefined}
      >
        <PendingLabel pending={pending} pendingText="送信中">
          {INPUT_REQUEST_TEXTS.completeNoChange}
        </PendingLabel>
      </m.button>
    </Button>
  );
}
