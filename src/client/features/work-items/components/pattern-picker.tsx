import { LayoutGroup } from "motion/react";
import { RadioGroup } from "radix-ui";
import { type Ref, useId } from "react";

import { SelectionPill } from "@/client/components/selection-pill";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { shownPatternOf } from "@/client/features/work-items/lib/work-item-pattern";
import {
  type FlowPattern,
  isFlowPattern,
  patternChoicesOf,
} from "@/shared/flow-pattern";
import { PATTERN_LABELS } from "@/shared/work-item-labels";

/**
 * パターンを、並んだボタンから 1 つ選ぶ。矢印キーで選び直せる。選択の地は、選んだ項目へ滑って移る。
 *
 * 並べるのは、種別が選べるパターン(`patternChoicesOf`)である。選んでいなければ、種別の既定のパターンを選んだ形で出す。
 * 選べるパターンが1つだけの種別には、呼ぶ側が、この欄を置かない。
 * 見た目と動きは、種別を選ぶ欄(`KindPicker`)と同じにする。
 *
 * @param props `value` は、入力が持つ選んだパターン(種別の既定のときは null)。`onChange` は、選んだパターンを渡して呼ぶ。
 */
export function PatternPicker({
  ref,
  kind,
  value,
  onChange,
  labelledBy,
  describedBy,
  invalid,
}: {
  ref: Ref<HTMLDivElement>;
  kind: WorkItemKind;
  value: FlowPattern | null;
  onChange: (pattern: FlowPattern) => void;
  labelledBy: string;
  describedBy: string | undefined;
  invalid: boolean;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。同じ部品がほかにも描かれたとき、地を取り合わないため。
  const layoutGroupId = useId();
  const shown = shownPatternOf(kind, value);
  return (
    <LayoutGroup id={layoutGroupId}>
      <RadioGroup.Root
        ref={ref}
        value={shown}
        onValueChange={(picked) => {
          if (isFlowPattern(picked)) onChange(picked);
        }}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="inline-flex w-fit flex-wrap gap-0.5 rounded-lg bg-muted p-0.5"
      >
        {patternChoicesOf(kind).map((pattern) => (
          <RadioGroup.Item
            key={pattern}
            value={pattern}
            className="relative isolate h-8 rounded-md px-4 text-sm font-medium text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:text-foreground"
          >
            {shown === pattern && (
              <SelectionPill layoutId="pattern-selection" />
            )}
            {PATTERN_LABELS[pattern]}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </LayoutGroup>
  );
}
