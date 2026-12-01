import { RadioGroup } from "radix-ui";
import type { Ref } from "react";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import {
  KIND_LABELS,
  WORK_ITEM_KINDS,
} from "@/client/features/work-items/hooks/work-item-labels";

/** 種別を、並んだ 3 つのボタンから 1 つ選ぶ。矢印キーで選び直せる。 */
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
  return (
    <RadioGroup.Root
      ref={ref}
      value={value}
      onValueChange={onChange}
      aria-labelledby={labelledBy}
      aria-describedby={errorId}
      aria-invalid={errorId !== undefined || undefined}
      className="inline-flex w-fit gap-0.5 rounded-lg bg-muted p-0.5"
    >
      {WORK_ITEM_KINDS.map((kind) => (
        <RadioGroup.Item
          key={kind}
          value={kind}
          className="h-8 rounded-md px-4 text-sm font-medium text-muted-foreground transition-[color,background-color,box-shadow] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:bg-background data-[state=checked]:text-foreground data-[state=checked]:shadow-sm dark:data-[state=checked]:bg-input/60"
        >
          {KIND_LABELS[kind]}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
