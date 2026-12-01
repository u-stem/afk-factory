import { CheckIcon } from "lucide-react";
import { m, type Transition } from "motion/react";
import { RadioGroup } from "radix-ui";
import { useRef } from "react";
import { ThemeThumbnail } from "@/client/features/settings/components/theme-thumbnail";
import { useTheme } from "@/client/hooks/use-theme";
import { parseThemePreference, type ThemePreference } from "@/client/lib/theme";

const OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: "light", label: "ライト" },
  { value: "dark", label: "ダーク" },
  { value: "system", label: "自動" },
];

const CHECK_SPRING: Transition = {
  type: "spring",
  stiffness: 500,
  damping: 24,
};

/** テーマを、画面の縮図を描いたカードで選ぶ。 */
export function ThemePicker({ labelledBy }: { labelledBy: string }) {
  const { preference, setPreference } = useTheme();
  // 円を広げる演出の中心にするため、カードの要素を値ごとに覚えておく。
  const cards = useRef(new Map<ThemePreference, HTMLElement>());

  const handleChange = (value: string) => {
    const next = parseThemePreference(value);
    const rect = cards.current.get(next)?.getBoundingClientRect();
    setPreference(
      next,
      rect && { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
    );
  };

  return (
    <RadioGroup.Root
      value={preference}
      onValueChange={handleChange}
      aria-labelledby={labelledBy}
      orientation="horizontal"
      className="grid grid-cols-3 gap-3.5"
    >
      {OPTIONS.map(({ value, label }) => (
        <RadioGroup.Item
          key={value}
          value={value}
          ref={(element) => {
            if (element !== null) cards.current.set(value, element);
            return () => {
              cards.current.delete(value);
            };
          }}
          className="group rounded-xl outline-none"
        >
          <span
            aria-hidden="true"
            className="relative block aspect-[16/10] overflow-hidden rounded-[10px] border border-border transition-[translate] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-focus-visible:outline-2 group-focus-visible:outline-offset-[5px] group-focus-visible:outline-ring group-data-[state=checked]:shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--primary)]"
          >
            <ThemeThumbnail preference={value} />
            <m.span
              initial={false}
              animate={{ scale: preference === value ? 1 : 0 }}
              transition={CHECK_SPRING}
              className="absolute right-2 bottom-2 grid size-5.5 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm"
            >
              <CheckIcon className="size-3" strokeWidth={3} />
            </m.span>
          </span>
          <span className="mt-2.5 block text-center text-[13px] text-muted-foreground group-data-[state=checked]:font-semibold group-data-[state=checked]:text-foreground">
            {label}
          </span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
