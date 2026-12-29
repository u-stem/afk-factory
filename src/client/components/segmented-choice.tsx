import { LayoutGroup } from "motion/react";
import { type Ref, useId } from "react";

import { SelectionPill } from "@/client/components/selection-pill";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";

/**
 * 1つだけを選ぶ、短い名前の並び。区切りのない1本の帯に並べ、選んだ項目の上に地を置く。
 *
 * 選び直すと、地が滑って移る(`SelectionPill`)。Tab と矢印キーの決まりは `docs/ui/principles.md` の「1つだけを選ぶ組」にある。
 * 狭い幅では、帯を幅いっぱいにし、各項目を文字の幅に合わせて分ける。
 * 375px 未満では、文字をもう一段小さくし、項目の間と余白を詰める。5つの項目の文字だけで 320px の幅に近い帯があり、12px では収まらないため。
 *
 * @param props.options 選択肢。並べる順である。
 * @param props.value 選んでいる値。何も選んでいなければ空文字にする。
 * @param props.onValueChange 値が選ばれたときに呼ぶ関数。
 * @param props.labelledBy 並びの名前になる要素の ID。
 * @param props.groupRef 並びの要素。フォーカスを移す先を探すのに使う。
 */
export function SegmentedChoice({
  options,
  value,
  onValueChange,
  labelledBy,
  groupRef,
}: {
  options: readonly { readonly value: string; readonly label: string }[];
  value: string;
  onValueChange: (value: string) => void;
  labelledBy: string;
  groupRef?: Ref<HTMLDivElement> | undefined;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。並びが2つ描かれても、地を取り合わないため。
  const layoutGroupId = useId();
  return (
    <LayoutGroup id={layoutGroupId}>
      <RadioGroup
        ref={groupRef}
        value={value}
        onValueChange={onValueChange}
        aria-labelledby={labelledBy}
        className="flex w-full gap-0 rounded-lg bg-muted p-0.5 min-[375px]:gap-0.5 sm:inline-flex sm:w-fit"
      >
        {options.map((option) => (
          <RadioGroupItem
            key={option.value}
            value={option.value}
            className="relative isolate h-7 flex-auto rounded-md px-0 text-[11px] font-medium whitespace-nowrap text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:text-foreground min-[375px]:px-1 min-[375px]:text-xs sm:flex-none sm:px-3 sm:text-note"
          >
            {value === option.value && <SelectionPill layoutId="selection" />}
            {option.label}
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </LayoutGroup>
  );
}
