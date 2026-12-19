import { LayoutGroup } from "motion/react";
import { type Ref, useId } from "react";

import { SelectionPill } from "@/client/components/selection-pill";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import type { CloseReason } from "@/client/features/work-items/api/work-items-api";
import { useCloseReason } from "@/client/features/work-items/hooks/use-close-reason";
import { toCloseReason } from "@/client/features/work-items/lib/close-reason";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";

/**
 * 閉じた理由を選ぶ並び。5つの理由を1列に並べる。選んでいなければ、どれも選んでいない見た目にする。
 *
 * 選んだ理由の上に選択の地を置き、選び直すと地が滑って移る(`SelectionPill`)。
 * 記録する回(`CloseReasonPicker`)と、PR を閉じてやり直すダイアログが、同じ並びを使う。
 *
 * @param value 選んでいる理由。選んでいなければ null。
 * @param onChange 理由を選んだときに呼ぶ。
 * @param labelledBy 並びの名前になる要素の ID。
 * @param groupRef 並びの要素。フォーカスを移す先を探すのに使う。
 */
export function CloseReasonOptions({
  value,
  onChange,
  labelledBy,
  groupRef,
}: {
  value: CloseReason | null;
  onChange: (reason: CloseReason) => void;
  labelledBy: string;
  groupRef?: Ref<HTMLDivElement>;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。並びが2つ描かれても、地を取り合わないため。
  const layoutGroupId = useId();
  return (
    <LayoutGroup id={layoutGroupId}>
      {/* 選んでいない間は、値を空にする。Radix は、どの項目も選ばれていない並びとして扱う。 */}
      {/* 狭い幅では、並びを幅いっぱいにし、各項目を文字の幅に合わせて分ける。 */}
      {/* 375px 未満では、文字をもう一段小さくし、項目の間と余白を詰める。5つの理由の文字だけで 320px の並びの幅に近く、12px では収まらないため。 */}
      <RadioGroup
        ref={groupRef}
        value={value ?? ""}
        onValueChange={(next) => {
          const reason = toCloseReason(next);
          if (reason !== undefined) onChange(reason);
        }}
        aria-labelledby={labelledBy}
        className="flex w-full gap-0 rounded-lg bg-muted p-0.5 min-[375px]:gap-0.5 sm:inline-flex sm:w-fit"
      >
        {CLOSE_REASONS.map((reason) => (
          <RadioGroupItem
            key={reason}
            value={reason}
            className="relative isolate h-7 flex-auto rounded-md px-0 text-[11px] font-medium whitespace-nowrap text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:text-foreground min-[375px]:px-1 min-[375px]:text-xs sm:flex-none sm:px-3 sm:text-[13px]"
          >
            {value === reason && (
              <SelectionPill layoutId="close-reason-selection" />
            )}
            {CLOSE_REASON_LABELS[reason]}
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </LayoutGroup>
  );
}

/**
 * PR を閉じた回の、閉じた理由を選ぶ並び。1回押せば記録する。
 *
 * まだ選んでいなければ、どれも選んでいない見た目にする。トーストは出さない。選んだ見た目が結果であるため。
 */
export function CloseReasonPicker({
  itemId,
  runId,
  recorded,
}: {
  itemId: string;
  runId: string;
  recorded: CloseReason | null;
}) {
  const labelId = useId();
  const { shown, choose } = useCloseReason(itemId, runId, recorded);
  return (
    <div className="flex flex-col gap-1.5 pt-1 pb-2.5">
      <p id={labelId} className="text-[13px] text-muted-foreground">
        PR を閉じた理由
      </p>
      <CloseReasonOptions
        value={shown}
        onChange={choose}
        labelledBy={labelId}
      />
    </div>
  );
}
