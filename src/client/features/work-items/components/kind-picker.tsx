import { LayoutGroup } from "motion/react";
import { type Ref, useId } from "react";

import { SelectionPill } from "@/client/components/selection-pill";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { KindLabel } from "@/client/features/work-items/components/kind-status-label";
import type { KindChoice } from "@/client/features/work-items/lib/kind-availability";
import { KIND_LABELS } from "@/shared/work-item-labels";

/**
 * 種別を、並んだボタンから1つ選ぶ。矢印キーで選び直せる。選択の地は、選んだ項目へ滑って移る。
 *
 * `choices` は並べる種別。押せない種別(`disabled`)は、隠さずに、ほかの押せない部品(`Button`、`Input`)と同じ薄さ(`opacity-50`)で出し、押せなくする。理由は、呼び出し側が欄の下の文で伝える。色だけでは伝えない。
 * `choices` が null のときは、選べず、変えられもない種別(編集の初期設定のタスク)で、選ぶ欄に見せず、アイコンと文字だけで出す。
 * `describedBy` には、理由の文とエラーの文の ID を渡す。
 */
export function KindPicker({
  ref,
  value,
  onChange,
  labelledBy,
  describedBy,
  invalid,
  choices,
}: {
  ref: Ref<HTMLDivElement>;
  value: WorkItemKind;
  onChange: (value: string) => void;
  labelledBy: string;
  describedBy: string | undefined;
  invalid: boolean;
  choices: readonly KindChoice[] | null;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。同じ部品がほかにも描かれたとき、地を取り合わないため。
  const layoutGroupId = useId();

  if (choices === null) {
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
      <RadioGroup
        ref={ref}
        value={value}
        onValueChange={onChange}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="inline-flex w-fit flex-wrap gap-0.5 rounded-lg bg-muted p-0.5"
      >
        {choices.map(({ kind, disabled }) => (
          <RadioGroupItem
            key={kind}
            value={kind}
            disabled={disabled}
            className="relative isolate h-8 rounded-md px-4 text-sm font-medium text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-muted-foreground data-[state=checked]:text-foreground"
          >
            {value === kind && <SelectionPill layoutId="kind-selection" />}
            {KIND_LABELS[kind]}
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </LayoutGroup>
  );
}
