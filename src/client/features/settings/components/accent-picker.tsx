import { CheckIcon } from "lucide-react";
import { m, type Transition } from "motion/react";
import { RadioGroup } from "radix-ui";
import { useLayoutEffect, useRef, useState } from "react";
import { useAccent } from "@/client/features/settings/hooks/use-accent";
import {
  ACCENT_IDS,
  ACCENT_LABELS,
  type AccentId,
  parseAccent,
} from "@/client/lib/accent";

const HALO_TRANSITION: Transition = { duration: 0.4, ease: [0.22, 1, 0.36, 1] };
const CHECK_SPRING: Transition = {
  type: "spring",
  stiffness: 500,
  damping: 24,
};

// 輪(42px)は丸(32px)より一回り大きく、四方に 5px ずつはみ出す。
const HALO_OFFSET_PX = 5;

type Point = { x: number; y: number };

/** アクセント色を、色の丸で選ぶ。選択を示す輪は、選んだ丸へ滑って移る。 */
export function AccentPicker({ labelledBy }: { labelledBy: string }) {
  const { accent, setAccent } = useAccent();
  // ホバーかフォーカスしている丸。名前の表示に使う。
  const [pointed, setPointed] = useState<AccentId | null>(null);
  // 位置を測るまでは輪を描かない。最初の表示で輪が滑り込むのを防ぐため。
  const [haloAt, setHaloAt] = useState<Point | null>(null);
  const swatches = useRef(new Map<AccentId, HTMLElement>());

  useLayoutEffect(() => {
    const measure = () => {
      const swatch = swatches.current.get(accent);
      if (swatch === undefined) return;
      setHaloAt({
        x: swatch.offsetLeft - HALO_OFFSET_PX,
        y: swatch.offsetTop - HALO_OFFSET_PX,
      });
    };
    measure();
    // 幅が変わって丸が折り返すと位置も変わるので、測り直す。
    const observer = new ResizeObserver(measure);
    const group = swatches.current.get(accent)?.parentElement;
    if (group) observer.observe(group);
    return () => observer.disconnect();
  }, [accent]);

  return (
    <div>
      <RadioGroup.Root
        value={accent}
        onValueChange={(value) => setAccent(parseAccent(value))}
        aria-labelledby={labelledBy}
        orientation="horizontal"
        className="relative flex flex-wrap gap-3 p-1"
      >
        {haloAt && (
          <m.span
            aria-hidden="true"
            initial={false}
            animate={haloAt}
            transition={HALO_TRANSITION}
            className="pointer-events-none absolute top-0 left-0 size-[42px] rounded-full border-2 border-primary"
          />
        )}
        {ACCENT_IDS.map((id) => (
          <RadioGroup.Item
            key={id}
            value={id}
            aria-label={ACCENT_LABELS[id]}
            // この丸の中だけ、その色のトークンが効く(globals.css の割り当て)。
            data-accent={id}
            ref={(element) => {
              if (element !== null) swatches.current.set(id, element);
              return () => {
                swatches.current.delete(id);
              };
            }}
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
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      {/* 読み上げは丸の aria-label が担うので、ここは隠す。高さを固定し、名前が変わってもずれないようにする。 */}
      <p aria-hidden="true" className="mt-2.5 h-5 text-[13px] font-semibold">
        {ACCENT_LABELS[pointed ?? accent]}
      </p>
    </div>
  );
}
