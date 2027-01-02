import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  BellIcon,
  BellOffIcon,
  BookOpenIcon,
  BotIcon,
  BotOffIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  CheckIcon,
  CircleDotDashedIcon,
  CircleDotIcon,
  CoffeeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestIcon,
  HistoryIcon,
  LightbulbIcon,
  ListTodoIcon,
  type LucideIcon,
  MessageCircleIcon,
  MonitorIcon,
  MonitorOffIcon,
  MoonIcon,
  PlusIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react";
import { useEffect } from "react";

import { usePageCommands } from "@/client/components/page-commands";
import {
  type PaletteDoc,
  PaletteDocList,
  type PaletteDocSearch,
} from "@/client/components/palette-docs";
import {
  type PaletteWorkItem,
  PaletteWorkItemList,
  type PaletteWorkItemSearch,
} from "@/client/components/palette-work-items";
import { ProductMark } from "@/client/components/product-mark";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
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
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { useTheme } from "@/client/hooks/use-theme";
import { ACCENT_IDS, ACCENT_LABELS } from "@/client/lib/accent";
import { isOnScreen, isScreenOrTabOf } from "@/client/lib/arrival-focus";
import { isReadingDocs } from "@/client/lib/docs-path";
import { paletteFilter } from "@/client/lib/palette-search";
import { isApplePlatform, matchesShortcut } from "@/client/lib/shortcut";
import { isStatsPath } from "@/client/lib/stats-path";
import type { SwitchState } from "@/client/lib/switch-state";
import type { ThemePreference } from "@/client/lib/theme";
import { SCHEDULED_CHECKS_PATH } from "@/shared/scheduled-check-path";

/** ⌘K に並べるプロダクト。パレットは機能を import できないので、受け取る形を自前で持つ。 */
type PaletteProduct = { readonly id: string; readonly name: string };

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

// 今選んでいる行の印。アイコンは読み上げに出ないので、文でも伝える。
function ChosenMark() {
  return (
    <>
      <span className="sr-only">（選択中）</span>
      <CheckIcon className="ml-auto" />
    </>
  );
}

// 「プロダクトを追加」。`run` は、パレットを閉じてから呼ぶ関数。追加できない画面(デバイス)では、並べない。
function AddProductItem({
  onAdd,
  run,
}: {
  onAdd: (() => void) | undefined;
  run: (command: () => void) => void;
}) {
  if (onAdd === undefined) return null;
  return (
    <CommandItem
      keywords={["add", "new", "product", "プロダクト", "追加"]}
      onSelect={() => run(onAdd)}
    >
      <PlusIcon />
      プロダクトを追加
    </CommandItem>
  );
}

// 検索の欄。スマホの幅では、長い案内の文が途中で切れるので、短くする。
function PaletteInput() {
  return (
    <CommandInput
      placeholder={
        usePhoneWidth() ? "検索" : "操作や画面、ドキュメント、タスクを検索…"
      }
    />
  );
}

/**
 * ⌘K(Apple 以外では Ctrl+K)で開く、操作、画面の移動、外観の切り替え、ドキュメントとタスクの検索のパレット。
 *
 * パレットは機能を import できないので、追加のダイアログを直接は開かない。
 * 「タスクを追加」と「プロダクトを追加」を選んだときは、パレットを閉じてから、アプリの枠から受け取った関数を呼ぶ。
 * プロダクトの一覧も、アプリの枠から受け取り、「移動」に並べる。
 * 「アシスタントに聞く」は、「プロダクトを追加」の次に並べる。
 * 「離席する」は、「自動進行」の前に並べる。サイドバーのフッターの並びと同じにするため。
 * 「GitHub と同期」は、「アシスタントに聞く」と「離席する」の間に並べる。Issue からの追加と PR のレビューが両方とも切れていれば、アプリの枠が `onSyncGithub` を渡さないので、並べない。
 * 「移動」の最後に、終えた離席があるときだけ、「前回の離席」を並べる。最後の離席の要約を、いつでも開き直せるようにするため。
 * 終えた離席がなければ、アプリの枠が `onOpenLastAway` を渡さないので、並べない。
 * 「自動進行」と「Issue からの追加」と「PR のレビュー」と「スリープの防止」と「通知」の入切も、アプリの枠から受け取り、「操作」の最後に、この順で並べる。
 * 「自動進行」と「スリープの防止」は、ファクトリーを読めていなければ並べない。
 * デバイスの入口が断る操作は、アプリの枠が渡さないので、デバイスでは並べない。
 * 「通知」は、このブラウザだけの設定なので、ファクトリーの状態に依らず並べる。通知の API がないブラウザでは並べない。
 * 今の画面が `Page` の `commands` で渡したコマンドは、「操作」の後に、その画面の見出しのグループで出す。
 * 画面のコマンドのうち、自分でフォーカスを移すもの(`movesFocus`)は、ダイアログを開く「操作」のコマンドと同じく、フォーカスを戻さずに閉じてから呼ぶ。
 * 何か打つと、当たったドキュメントのページと見出しを、コマンドの下に出し、当たったタスクを、いちばん下のグループに出す。
 * 読み方と当て方は機能が持つので、アプリの枠から `searchDocs` と `searchWorkItems` を受け取る。
 */
export function CommandPalette({
  onAddWorkItem,
  onAddProduct,
  onOpenAssistant,
  products,
  onStartAway,
  onSyncGithub,
  onOpenLastAway,
  autoRun,
  issueIntake,
  pullRequestReview,
  keepAwake,
  notifications,
  searchDocs,
  searchWorkItems,
}: {
  onAddWorkItem: () => void;
  onAddProduct: (() => void) | undefined;
  onOpenAssistant: () => void;
  products: readonly PaletteProduct[];
  onStartAway: () => void;
  onSyncGithub: (() => void) | undefined;
  onOpenLastAway: (() => Promise<void> | void) | undefined;
  autoRun: SwitchState | undefined;
  issueIntake: SwitchState | undefined;
  pullRequestReview: SwitchState | undefined;
  keepAwake: SwitchState | undefined;
  notifications: SwitchState | undefined;
  searchDocs: PaletteDocSearch;
  searchWorkItems: PaletteWorkItemSearch;
}) {
  const {
    open,
    setOpen,
    toggle,
    closeAndRun,
    closeWithoutRestoringFocus,
    returnFocusAfterClose,
    trackContent,
  } = useCommandPalette();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const readingDocs = useRouterState({
    select: (s) => isReadingDocs(s.matches),
  });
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

  // 選んだらすぐ閉じてから実行する(closeAndRun)。テーマの円の演出は使わない(パレットが閉じる動きと重なるため)。
  // 移動は、移り終えてから解決する Promise を返す。閉じた後のフォーカスを、移り終えるまで決めずに待たせるため。
  // 統計のように、タブを持つ画面は、どのタブにいても、すでにその画面にいるものとして動かさない。
  // 統計の根(`/stats`)へ移ると、「概要」のタブへ置き換わり、開いているタブ、期間、絞り込みが失われるため。
  const go = (
    to:
      | "/"
      | "/docs"
      | "/proposals"
      | "/scheduled-checks"
      | "/settings"
      | "/stats",
  ) => {
    const here =
      to === "/stats"
        ? isStatsPath(pathname)
        : to === "/docs"
          ? readingDocs
          : isOnScreen(pathname, to);
    closeAndRun(() => (here ? undefined : navigate({ to })));
  };

  const goToProduct = (id: string) => {
    closeAndRun(() =>
      isOnScreen(pathname, `/products/${id}`)
        ? undefined
        : navigate({ to: "/products/$id", params: { id } }),
    );
  };

  // 詳細のどのタブにいても、同じタスクの画面にいるものとして動かさない。
  const goToWorkItem = (item: PaletteWorkItem) => {
    closeAndRun(() =>
      isScreenOrTabOf(pathname, `/items/${item.id}`)
        ? undefined
        : navigate(item.target),
    );
  };

  const goToDoc = ({ slug, heading }: PaletteDoc) => {
    closeAndRun(() =>
      navigate({
        to: "/docs/$page",
        params: { page: slug },
        hash: heading?.id ?? "",
      }),
    );
  };

  // ダイアログを開くコマンドと、欄へフォーカスを移すコマンドでは、開く前の要素へフォーカスを戻さない。
  // 開いたダイアログが最初の欄へ、コマンドが欄へ、自分で移すため。
  // 開いているほかのダイアログは、開く側が閉じる(use-shared-dialog.ts のダイアログの組)。
  const handOffFocus = (command: () => void) => {
    closeWithoutRestoringFocus();
    command();
  };

  return (
    // CommandDialog ではなく組み立てる。onCloseAutoFocus を中身へ渡すため(CommandDialog は渡さない)。
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogHeader className="sr-only">
        <DialogTitle>検索と操作</DialogTitle>
        <DialogDescription>
          操作、画面の移動、外観の切り替え、ドキュメント、タスクを検索します。
        </DialogDescription>
      </DialogHeader>
      <DialogContent
        ref={trackContent}
        // 縦に中央寄せだと、絞り込みで一覧が縮むたびに入力欄が動く。上に固定して入力欄を動かさない。
        className="top-[15vh] translate-y-0 overflow-hidden p-0"
        // 閉じるのは Esc か外側のクリック。閉じるボタンは置かない。
        showCloseButton={false}
        onCloseAutoFocus={returnFocusAfterClose}
      >
        {/* 中の部品の大きさは、CommandDialog と同じにする。 */}
        <Command
          filter={paletteFilter}
          className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-item]_svg]:w-5"
        >
          <PaletteInput />
          <PaletteWorkItemList search={searchWorkItems} onSelect={goToWorkItem}>
            {/* 開いてすぐ Enter で追加できるよう、操作を先頭に置く。 */}
            <CommandGroup heading="操作">
              <CommandItem
                keywords={["add", "new", "work item", "追加"]}
                onSelect={() => handOffFocus(onAddWorkItem)}
              >
                <PlusIcon />
                タスクを追加
              </CommandItem>
              <AddProductItem onAdd={onAddProduct} run={handOffFocus} />
              <CommandItem
                keywords={["assistant", "chat", "ai", "質問", "アシスタント"]}
                onSelect={() => handOffFocus(onOpenAssistant)}
              >
                <MessageCircleIcon />
                アシスタントに聞く
              </CommandItem>
              {onSyncGithub !== undefined && (
                <CommandItem
                  keywords={[
                    "sync",
                    "github",
                    "issue",
                    "pr",
                    "ラベル",
                    "今すぐ",
                  ]}
                  onSelect={() => closeAndRun(onSyncGithub)}
                >
                  <RefreshCwIcon />
                  GitHub と同期
                </CommandItem>
              )}
              <CommandItem
                keywords={["離席", "away", "afk"]}
                onSelect={() => closeAndRun(onStartAway)}
              >
                <CoffeeIcon />
                離席する
              </CommandItem>
              {autoRun !== undefined && (
                <CommandItem
                  keywords={["自動", "自動進行", "auto run"]}
                  onSelect={() =>
                    closeAndRun(() => autoRun.setChecked(!autoRun.checked))
                  }
                >
                  {autoRun.checked ? <BotOffIcon /> : <BotIcon />}
                  {autoRun.checked ? "自動進行を止める" : "自動進行を始める"}
                </CommandItem>
              )}
              {issueIntake !== undefined && (
                <CommandItem
                  keywords={["issue", "issues", "github", "ラベル", "追加"]}
                  onSelect={() =>
                    closeAndRun(() =>
                      issueIntake.setChecked(!issueIntake.checked),
                    )
                  }
                >
                  {issueIntake.checked ? (
                    <CircleDotDashedIcon />
                  ) : (
                    <CircleDotIcon />
                  )}
                  {issueIntake.checked
                    ? "Issue からの追加を止める"
                    : "Issue からの追加を始める"}
                </CommandItem>
              )}
              {pullRequestReview !== undefined && (
                <CommandItem
                  keywords={[
                    "pr",
                    "pull request",
                    "review",
                    "レビュー",
                    "github",
                  ]}
                  onSelect={() =>
                    closeAndRun(() =>
                      pullRequestReview.setChecked(!pullRequestReview.checked),
                    )
                  }
                >
                  {pullRequestReview.checked ? (
                    <GitPullRequestClosedIcon />
                  ) : (
                    <GitPullRequestIcon />
                  )}
                  {pullRequestReview.checked
                    ? "PR のレビューを止める"
                    : "PR のレビューを始める"}
                </CommandItem>
              )}
              {keepAwake !== undefined && (
                <CommandItem
                  keywords={["スリープ", "スリープの防止", "sleep", "awake"]}
                  onSelect={() =>
                    closeAndRun(() => keepAwake.setChecked(!keepAwake.checked))
                  }
                >
                  {keepAwake.checked ? <MonitorOffIcon /> : <MonitorIcon />}
                  {keepAwake.checked
                    ? "スリープを有効にする"
                    : "スリープを無効にする"}
                </CommandItem>
              )}
              {notifications !== undefined && (
                <CommandItem
                  keywords={["通知", "notification", "notify", "alert"]}
                  onSelect={() =>
                    closeAndRun(() =>
                      notifications.setChecked(!notifications.checked),
                    )
                  }
                >
                  {notifications.checked ? <BellOffIcon /> : <BellIcon />}
                  {notifications.checked
                    ? "通知を無効にする"
                    : "通知を有効にする"}
                </CommandItem>
              )}
            </CommandGroup>
            {/* 先頭には置かない。開くと先頭が選ばれるので、すぐ Enter で実行されてしまうため。 */}
            {pageCommands !== undefined && (
              <>
                <CommandSeparator />
                <CommandGroup heading={pageCommands.heading}>
                  {pageCommands.commands.map(
                    ({
                      id,
                      label,
                      icon: Icon,
                      keywords,
                      movesFocus,
                      onSelect,
                    }) => (
                      <CommandItem
                        key={id}
                        keywords={[...keywords]}
                        onSelect={() =>
                          movesFocus === true
                            ? handOffFocus(onSelect)
                            : closeAndRun(onSelect)
                        }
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
                タスク
              </CommandItem>
              <CommandItem
                keywords={["stats", "metrics", "数字", "集計"]}
                onSelect={() => go("/stats")}
              >
                <ChartColumnIcon />
                統計
              </CommandItem>
              <CommandItem
                keywords={[
                  "proposals",
                  "audit",
                  "improvements",
                  "監査",
                  "改善",
                ]}
                onSelect={() => go("/proposals")}
              >
                <LightbulbIcon />
                提案
              </CommandItem>
              <CommandItem
                keywords={["scheduled checks", "cron", "schedule", "定期実行"]}
                onSelect={() => go(SCHEDULED_CHECKS_PATH)}
              >
                <CalendarClockIcon />
                点検
              </CommandItem>
              {products.map((product) => (
                // 値に「プロダクト」を添える。名前が「設定」のようにほかの項目と同じでも、選ばれた印を取り違えないため。
                <CommandItem
                  key={product.id}
                  value={`プロダクト ${product.name}`}
                  keywords={["product"]}
                  onSelect={() => goToProduct(product.id)}
                >
                  <ProductMark name={product.name} place="palette" />
                  {product.name}
                </CommandItem>
              ))}
              <CommandItem
                keywords={["docs", "help", "guide", "使い方", "ヘルプ"]}
                onSelect={() => go("/docs")}
              >
                <BookOpenIcon />
                ドキュメント
              </CommandItem>
              <CommandItem
                keywords={["settings"]}
                onSelect={() => go("/settings")}
              >
                <SlidersHorizontalIcon />
                設定
              </CommandItem>
              {onOpenLastAway !== undefined && (
                <CommandItem
                  keywords={["離席", "おかえり", "away", "summary", "要約"]}
                  onSelect={() =>
                    closeAndRun(() =>
                      isOnScreen(pathname, "/welcome-back")
                        ? undefined
                        : onOpenLastAway(),
                    )
                  }
                >
                  <HistoryIcon />
                  前回の離席
                </CommandItem>
              )}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="テーマ">
              {THEMES.map(({ value, label, icon: Icon, keywords }) => (
                <CommandItem
                  key={value}
                  // 省くと行の文が値になり、選択中の印まで検索に掛かる。
                  value={label}
                  keywords={keywords}
                  onSelect={() => closeAndRun(() => setPreference(value))}
                >
                  <Icon />
                  {label}
                  {preference === value && <ChosenMark />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="アクセント色">
              {ACCENT_IDS.map((id) => (
                <CommandItem
                  key={id}
                  value={ACCENT_LABELS[id]}
                  keywords={[id, "accent", "アクセント色"]}
                  onSelect={() => closeAndRun(() => setAccent(id))}
                >
                  {/* この丸の中だけ、その色のトークンが効く(globals.css の割り当て)。 */}
                  <span
                    aria-hidden="true"
                    data-accent={id}
                    className="size-3.5 shrink-0 rounded-full bg-primary shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]"
                  />
                  {ACCENT_LABELS[id]}
                  {accent === id && <ChosenMark />}
                </CommandItem>
              ))}
            </CommandGroup>
            <PaletteDocList search={searchDocs} onSelect={goToDoc} />
          </PaletteWorkItemList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
