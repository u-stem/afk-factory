import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  CheckIcon,
  ListTodoIcon,
  type LucideIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react";
import { useEffect } from "react";

import { usePageCommands } from "@/client/components/page-commands";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/client/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { useAccent } from "@/client/hooks/use-accent";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { useTheme } from "@/client/hooks/use-theme";
import { ACCENT_IDS, ACCENT_LABELS } from "@/client/lib/accent";
import { isApplePlatform, matchesShortcut } from "@/client/lib/shortcut";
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

/**
 * ⌘K(Apple 以外では Ctrl+K)で開く、操作、画面の移動、外観の切替のパレット。
 *
 * パレットは機能を import できないので、追加のダイアログを直接は開かない。
 * 「項目を追加」を選んだときは、パレットを閉じてから、アプリの枠から受け取った `onAddWorkItem` を呼ぶ。
 * 今の画面が `Page` の `commands` で渡したコマンドは、「操作」の後に、その画面の見出しのグループで出す。
 */
export function CommandPalette({
  onAddWorkItem,
}: {
  onAddWorkItem: () => void;
}) {
  const {
    open,
    setOpen,
    toggle,
    closeWithoutRestoringFocus,
    returnFocusAfterClose,
  } = useCommandPalette();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { preference, setPreference } = useTheme();
  const { accent, setAccent } = useAccent();
  const pageCommands = usePageCommands();

  useEffect(() => {
    const apple = isApplePlatform(navigator.userAgent);
    const onKeyDown = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, "k", apple)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);

  // 選んだらすぐ閉じてから反映する。テーマの円の演出は使わない(パレットが閉じる動きと重なるため)。
  // 外観の切替では、開く前の要素へフォーカスを戻す。
  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  // 画面の移動では戻さない。移った先の画面へ、アプリの枠がフォーカスを移す(useFocusOnNavigation)。
  // 今の画面を選んだときはパスが変わらず枠もフォーカスを移さないので、開く前の要素へ戻す。
  const go = (to: "/" | "/settings") => {
    if (to === pathname) {
      setOpen(false);
      return;
    }
    closeWithoutRestoringFocus();
    void navigate({ to });
  };

  // ダイアログがフォーカスを受け取るので、開く前の要素へは戻さない。
  const addWorkItem = () => {
    closeWithoutRestoringFocus();
    onAddWorkItem();
  };

  // 画面のコマンドは、画面を移ることがある。
  // 失敗して画面が残るときは、開く前の要素へフォーカスが戻る。
  // 画面を移るときは、移った先の画面が印(data-arrival-focus)を付けた要素が受け取る。印がなければ見出しが受け取る。
  // 戻す先は、古い画面と一緒に外れるか、枠が後から移すフォーカスに上書きされる。
  const runPageCommand = (onSelect: () => void) => {
    setOpen(false);
    onSelect();
  };

  return (
    // CommandDialog ではなく組み立てる。onCloseAutoFocus を中身へ渡すため(CommandDialog は渡さない)。
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogHeader className="sr-only">
        <DialogTitle>検索と操作</DialogTitle>
        <DialogDescription>
          操作、画面の移動、外観の切替を検索します。
        </DialogDescription>
      </DialogHeader>
      <DialogContent
        // 縦に中央寄せだと、絞り込みで一覧が縮むたびに入力欄が動く。上に固定して入力欄を動かさない。
        className="top-[15vh] translate-y-0 overflow-hidden p-0"
        // 閉じるのは Esc か外側のクリック。閉じるボタンは置かない。
        showCloseButton={false}
        onCloseAutoFocus={returnFocusAfterClose}
      >
        {/* 中の部品の大きさは、CommandDialog と同じにする。 */}
        <Command className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-item]_svg]:w-5">
          <CommandInput placeholder="操作や画面、設定を検索…" />
          <CommandList>
            <CommandEmpty>見つかりません</CommandEmpty>
            {/* 開いてすぐ Enter で追加できるよう、操作を先頭に置く。 */}
            <CommandGroup heading="操作">
              <CommandItem
                keywords={["add", "new", "work item", "追加"]}
                onSelect={addWorkItem}
              >
                <PlusIcon />
                項目を追加
              </CommandItem>
            </CommandGroup>
            {/* 先頭には置かない。開くと先頭が選ばれるので、すぐ Enter で実行されてしまうため。 */}
            {pageCommands !== undefined && (
              <>
                <CommandSeparator />
                <CommandGroup heading={pageCommands.heading}>
                  {pageCommands.commands.map(
                    ({ id, label, icon: Icon, keywords, onSelect }) => (
                      <CommandItem
                        key={id}
                        keywords={[...keywords]}
                        onSelect={() => runPageCommand(onSelect)}
                      >
                        <Icon />
                        {label}
                      </CommandItem>
                    ),
                  )}
                </CommandGroup>
              </>
            )}
            <CommandSeparator />
            <CommandGroup heading="移動">
              <CommandItem
                keywords={["work items", "home", "一覧"]}
                onSelect={() => go("/")}
              >
                <ListTodoIcon />
                作業項目
              </CommandItem>
              <CommandItem
                keywords={["settings"]}
                onSelect={() => go("/settings")}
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
        </Command>
      </DialogContent>
    </Dialog>
  );
}
