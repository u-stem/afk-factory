import { CheckIcon } from "lucide-react";
import { LayoutGroup, m } from "motion/react";
import { useId, useState } from "react";

import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { useAccent } from "@/client/hooks/use-accent";
import {
  ACCENT_IDS,
  ACCENT_LABELS,
  type AccentId,
  parseAccent,
} from "@/client/lib/accent";
import { CHECK_SPRING, SELECTION_SLIDE } from "@/client/lib/motion";

/** アクセント色を、色の丸で選ぶ。選択を示す輪は、選んだ丸へ滑って移る。 */
export function AccentPicker({ labelledBy }: { labelledBy: string }) {
  const { accent, setAccent } = useAccent();
  // ホバーかフォーカスしている丸。名前の表示に使う。
  const [pointed, setPointed] = useState<AccentId | null>(null);
  // 輪の layoutId をこの部品の中に閉じ込める。ほかの部品の layoutId と取り合わないため。
  const layoutGroupId = useId();

  return (
    <div>
      <LayoutGroup id={layoutGroupId}>
        <RadioGroup
          value={accent}
          onValueChange={(value) => setAccent(parseAccent(value))}
          aria-labelledby={labelledBy}
          // 狭い箱では、丸の間を詰めて、8つを1行に収める。折り返すと、最後の1つだけが次の行に残るため。
          className="flex max-w-88 justify-between p-1"
        >
          {ACCENT_IDS.map((id) => (
            // 輪は丸の兄弟として、この包みの中に描く。丸の子にすると、ホバーで丸と一緒に大きくなる。
            <span key={id} className="relative size-8">
              <RadioGroupItem
                value={id}
                aria-label={ACCENT_LABELS[id]}
                // この丸の中だけ、その色のトークンが効く(globals.css の割り当て)。
                data-accent={id}
                onPointerEnter={() => setPointed(id)}
                onPointerLeave={() => setPointed(null)}
                onFocus={() => setPointed(id)}
                onBlur={() => setPointed(null)}
                className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)] transition-[scale] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none hover:scale-110 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[6px] focus-visible:outline-ring"
              >
                <m.span
                  initial={false}
                  animate={
                    accent === id
                      ? { scale: 1, opacity: 1 }
                      : { scale: 0.4, opacity: 0 }
                  }
                  transition={CHECK_SPRING}
                >
                  <CheckIcon className="size-3.5" strokeWidth={3} />
                </m.span>
              </RadioGroupItem>
              {accent === id && (
                <m.span
                  layoutId="accent-halo"
                  aria-hidden="true"
                  transition={SELECTION_SLIDE}
                  className="pointer-events-none absolute -inset-[5px] rounded-full border-2 border-ring"
                />
              )}
            </span>
          ))}
        </RadioGroup>
      </LayoutGroup>
      {/* 読み上げは丸の aria-label が担うので、ここは隠す。高さを固定し、名前が変わってもずれないようにする。 */}
      <p aria-hidden="true" className="mt-2.5 h-5 text-note font-semibold">
        {ACCENT_LABELS[pointed ?? accent]}
      </p>
    </div>
  );
}
