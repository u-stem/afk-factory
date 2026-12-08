import { LayoutGroup } from "motion/react";
import { RadioGroup } from "radix-ui";
import { type Ref, useId } from "react";

import { SelectionPill } from "@/client/components/selection-pill";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { KindLabel } from "@/client/features/work-items/components/kind-status-label";
import {
  kindFieldMode,
  PICKABLE_KINDS,
} from "@/client/features/work-items/lib/pickable-kinds";
import { KIND_LABELS } from "@/shared/work-item-labels";

/**
 * 種別を、並んだボタンから 1 つ選ぶ。矢印キーで選び直せる。選択の地は、選んだ項目へ滑って移る。
 * 初期設定の項目は、選べず、変えられもしない。選ぶ欄に見せず、アイコンと文字だけで出す。
 */
export function KindPicker({
  ref,
  value,
  onChange,
  labelledBy,
  errorId,
}: {
  ref: Ref<HTMLDivElement>;
  value: WorkItemKind;
  onChange: (value: string) => void;
  labelledBy: string;
  errorId: string | undefined;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。同じ部品がほかにも描かれたとき、地を取り合わないため。
  const layoutGroupId = useId();

  if (kindFieldMode(value) === "fixed") {
    return (
      <div
        ref={ref}
        role="group"
        aria-labelledby={labelledBy}
        className="inline-flex h-8 w-fit items-center rounded-lg bg-muted px-4 text-sm font-medium text-foreground"
      >
        <KindLabel kind={value} />
      </div>
    );
  }

  return (
    <LayoutGroup id={layoutGroupId}>
      <RadioGroup.Root
        ref={ref}
        value={value}
        onValueChange={onChange}
        aria-labelledby={labelledBy}
        aria-describedby={errorId}
        aria-invalid={errorId !== undefined || undefined}
        className="inline-flex w-fit gap-0.5 rounded-lg bg-muted p-0.5"
      >
        {PICKABLE_KINDS.map((kind) => (
          <RadioGroup.Item
            key={kind}
            value={kind}
            className="relative isolate h-8 rounded-md px-4 text-sm font-medium text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:text-foreground"
          >
            {value === kind && <SelectionPill layoutId="kind-selection" />}
            {KIND_LABELS[kind]}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </LayoutGroup>
  );
}
