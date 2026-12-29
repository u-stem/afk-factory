import { type Ref, useId } from "react";

import { SegmentedChoice } from "@/client/components/segmented-choice";
import type { CloseReason } from "@/client/features/work-items/api/work-items-api";
import { useCloseReason } from "@/client/features/work-items/hooks/use-close-reason";
import { toCloseReason } from "@/client/features/work-items/lib/close-reason";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";

const OPTIONS = CLOSE_REASONS.map((reason) => ({
  value: reason,
  label: CLOSE_REASON_LABELS[reason],
}));

/**
 * 閉じた理由を選ぶ並び。5つの理由を1列に並べる。選んでいなければ、どれも選んでいない見た目にする。
 *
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
  return (
    <SegmentedChoice
      options={OPTIONS}
      // 選んでいない間は、値を空にする。Radix は、どの項目も選ばれていない並びとして扱う。
      value={value ?? ""}
      onValueChange={(next) => {
        const reason = toCloseReason(next);
        if (reason !== undefined) onChange(reason);
      }}
      labelledBy={labelledBy}
      groupRef={groupRef}
    />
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
      <p id={labelId} className="text-note text-muted-foreground">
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
