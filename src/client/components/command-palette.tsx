import { useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  HomeIcon,
  type LucideIcon,
  MonitorIcon,
  MoonIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react";
import { useEffect } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/client/components/ui/command";
import { useAccent } from "@/client/hooks/use-accent";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { useTheme } from "@/client/hooks/use-theme";
import { ACCENT_IDS, ACCENT_LABELS } from "@/client/lib/accent";
import type { ThemePreference } from "@/client/lib/theme";

const THEMES: readonly {
  value: ThemePreference;
  label: string;
  icon: LucideIcon;
  keywords: string[];
}[] = [
  {
    value: "light",
    label: "ライト",
    icon: SunIcon,
    keywords: ["light", "テーマ"],
  },
  {
    value: "dark",
    label: "ダーク",
    icon: MoonIcon,
    keywords: ["dark", "テーマ"],
  },
  {
    value: "system",
    label: "自動",
    icon: MonitorIcon,
    keywords: ["system", "auto", "テーマ", "OS"],
  },
];

/** ⌘K(Apple 以外では Ctrl+K)で開く、画面の移動と外観の切替のパレット。 */
export function CommandPalette() {
  const { open, setOpen, toggle } = useCommandPalette();
  const navigate = useNavigate();
  const { preference, setPreference } = useTheme();
  const { accent, setAccent } = useAccent();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k") return;
      if (!(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);

  // 選んだらすぐ閉じてから反映する。テーマの円の演出は使わない(パレットが閉じる動きと重なるため)。
  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="検索と操作"
      description="画面の移動や外観の切替を検索します。"
    >
      <CommandInput placeholder="画面の移動や設定を検索…" />
      <CommandList>
        <CommandEmpty>見つかりません</CommandEmpty>
        <CommandGroup heading="移動">
          <CommandItem
            keywords={["home"]}
            onSelect={() => run(() => void navigate({ to: "/" }))}
          >
            <HomeIcon />
            ホーム
          </CommandItem>
          <CommandItem
            keywords={["settings"]}
            onSelect={() => run(() => void navigate({ to: "/settings" }))}
          >
            <SlidersHorizontalIcon />
            設定
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="テーマ">
          {THEMES.map(({ value, label, icon: Icon, keywords }) => (
            <CommandItem
              key={value}
              keywords={keywords}
              onSelect={() => run(() => setPreference(value))}
            >
              <Icon />
              {label}
              {preference === value && <CheckIcon className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="アクセント色">
          {ACCENT_IDS.map((id) => (
            <CommandItem
              key={id}
              keywords={[id, "accent", "アクセント色"]}
              onSelect={() => run(() => setAccent(id))}
            >
              {/* この丸の中だけ、その色のトークンが効く(globals.css の割り当て)。 */}
              <span
                aria-hidden="true"
                data-accent={id}
                className="size-3.5 shrink-0 rounded-full bg-primary shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]"
              />
              {ACCENT_LABELS[id]}
              {accent === id && <CheckIcon className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
