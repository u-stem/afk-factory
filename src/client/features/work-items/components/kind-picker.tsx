import { LayoutGroup, m } from "motion/react";
import { RadioGroup } from "radix-ui";
import { type Ref, useId } from "react";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import {
  KIND_LABELS,
  WORK_ITEM_KINDS,
} from "@/client/features/work-items/hooks/work-item-labels";
import { SELECTION_SLIDE } from "@/client/lib/motion";

/** 種別を、並んだ 3 つのボタンから 1 つ選ぶ。矢印キーで選び直せる。選択の地は、選んだ項目へ滑って移る。 */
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
        {WORK_ITEM_KINDS.map((kind) => (
          <RadioGroup.Item
            key={kind}
            value={kind}
            className="relative isolate h-8 rounded-md px-4 text-sm font-medium text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:text-foreground"
          >
            {/* 地は文字の兄弟にする。文字を子にすると、項目の幅が違うために地と一緒に伸び縮みする。 */}
            {value === kind && (
              <m.span
                layoutId="kind-selection"
                aria-hidden="true"
                transition={SELECTION_SLIDE}
                // 角の丸みと影は style に書く。className の値は、地の伸び縮みで歪む。
                // 丸みの 8 は項目と同じ rounded-md(--radius-md)。影は Tailwind の shadow-sm と同じ値。
                style={{
                  borderRadius: 8,
                  boxShadow:
                    "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
                }}
                className="pointer-events-none absolute inset-0 -z-10 bg-background dark:bg-input/60"
              />
            )}
            {KIND_LABELS[kind]}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </LayoutGroup>
  );
}
