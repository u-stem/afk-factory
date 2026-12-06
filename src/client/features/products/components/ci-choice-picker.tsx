import { LayoutGroup } from "motion/react";
import { RadioGroup } from "radix-ui";
import { useId } from "react";

import { SelectionPill } from "@/client/components/selection-pill";
import type {
  CiChoice,
  CiFinding,
} from "@/client/features/products/api/products-api";
import { CiText } from "@/client/features/products/components/ci-finding-list";
import {
  CI_CHOICE_LABELS,
  CI_CHOICES,
  ciChoiceNotes,
} from "@/client/features/products/lib/ci-exposure-text";

/**
 * CI の受け入れの進め方を、縦に並んだ2つから1つ選ぶ。矢印キーで選び直せる。
 *
 * 形は、作業項目の種別の選択(`KindPicker`)と揃える。選んだ地は、選んだ側へ滑って移る(`SelectionPill`)。
 * それぞれの下に、防げることと防げないことを1行ずつ出す。
 * 選んだことは、地の浮き(影)と見出しの色で示す。色だけでは示さない。
 */
export function CiChoicePicker({
  value,
  onChange,
  findings,
  labelledBy,
}: {
  value: CiChoice;
  onChange: (value: CiChoice) => void;
  findings: readonly CiFinding[];
  labelledBy: string;
}) {
  // 地の layoutId をこの部品の中に閉じ込める。行ごとのダイアログが、地を取り合わないため。
  const layoutGroupId = useId();
  return (
    <LayoutGroup id={layoutGroupId}>
      <RadioGroup.Root
        value={value}
        onValueChange={(next) => {
          // 渡る値は文字列なので、並びから引いて型を絞る。
          const chosen = CI_CHOICES.find((choice) => choice === next);
          if (chosen !== undefined) onChange(chosen);
        }}
        aria-labelledby={labelledBy}
        className="grid gap-0.5 rounded-lg bg-muted p-0.5"
      >
        {CI_CHOICES.map((choice) => {
          const notes = ciChoiceNotes(choice, findings);
          return (
            <RadioGroup.Item
              key={choice}
              value={choice}
              className="relative isolate rounded-md px-3 py-2.5 text-left text-muted-foreground transition-[color] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:text-foreground"
            >
              {value === choice && <SelectionPill layoutId="ci-choice" />}
              <span className="block text-sm font-medium">
                {CI_CHOICE_LABELS[choice]}
              </span>
              {/* 2行は、選んでいなくても読める濃さにする。選んだかは、地と見出しの色で示す。 */}
              <span className="mt-1 block text-[13px] text-pretty text-muted-foreground">
                <CiText parts={notes.prevents} />
              </span>
              <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">
                <CiText parts={notes.misses} />
              </span>
            </RadioGroup.Item>
          );
        })}
      </RadioGroup.Root>
    </LayoutGroup>
  );
}
