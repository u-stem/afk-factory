import { useCommandState } from "cmdk";
import { RotateCwIcon } from "lucide-react";
import { m } from "motion/react";
import {
  type ComponentProps,
  type Ref,
  useId,
  useLayoutEffect,
  useState,
} from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import {
  Command,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import { Skeleton } from "@/client/components/ui/skeleton";
import type { RepositoryCandidate } from "@/client/features/products/api/products-api";
import { useRepositoryCandidates } from "@/client/features/products/hooks/use-repository-candidates";
import {
  fullNameParts,
  hidesPicker,
  type PickerPurpose,
  pickerView,
  readAtText,
} from "@/client/features/products/lib/repository-picker";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isComposing } from "@/client/lib/keyboard";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 欄の見た目。`components/ui/input.tsx` の Input と同じにする。欄は、cmdk の選択を結ぶ自前の input で、Input の部品を使えないため。
const INPUT_CLASS = cn(
  "file:text-foreground placeholder:text-muted-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none md:text-sm",
  "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
  "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
);

/**
 * 候補の一覧を開く欄。cmdk の Input を使わず、自前の input に cmdk の選択だけを結ぶ。
 *
 * cmdk の Input は、`id`、`aria-labelledby`、`aria-expanded` を、渡した値の後に自分の値で上書きする。
 * そのままでは、`<Label htmlFor>` の「リポジトリ」が名前にならず、一覧を閉じていても開いていると読まれる。
 * ↑、↓、Enter は、cmdk の根(`Command`)が受けるので、自前の欄でも効く。
 * Home と End は、根へ渡さない。cmdk が先頭と末尾の候補へ移すのに使い、欄の中で文字の頭と末尾へ移れなくなるため。
 */
function PickerInput({
  open,
  listId,
  ...props
}: ComponentProps<"input"> & { open: boolean; listId: string }) {
  const activeId = useSelectedRowId(open, listId, props.value);
  return (
    <input
      {...props}
      type="text"
      role="combobox"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-autocomplete="list"
      aria-activedescendant={open ? activeId : undefined}
      onKeyDown={(event) => {
        if (event.key === "Home" || event.key === "End")
          event.stopPropagation();
      }}
    />
  );
}

// 選んでいる候補の行の ID を返す。読み上げのために、欄の `aria-activedescendant` に結ぶ。
// cmdk の `selectedItemId` は、↑ か ↓ を押すまで決まらない。開いた直後と打った直後に先頭を選んで見せても、知らせないため。
// cmdk は行の ID を自分で振るので、描いた後に、選んだ印(aria-selected)の付いた行を一覧から読む。
// 読んだ値は文字列なので、変わらなければ React は描き直さない。値を書くたびに描き直す繰り返しにならない。
// 選びの変化(cmdk の value)と、打った文字の変化で読み直す。打つと候補が入れ替わるため。
function useSelectedRowId(
  open: boolean,
  listId: string,
  query: ComponentProps<"input">["value"],
): string | undefined {
  const selected = useCommandState((state) => state.value);
  const [rowId, setRowId] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const row = open
      ? document
          .getElementById(listId)
          ?.querySelector('[cmdk-item][aria-selected="true"]')
      : null;
    setRowId(row?.id === undefined || row.id === "" ? undefined : row.id);
  }, [open, listId, selected, query]);
  return open ? rowId : undefined;
}

function LoadingRows() {
  return (
    <div aria-busy="true" className="flex flex-col gap-1 p-1">
      <span className="sr-only">読み込んでいます</span>
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} aria-hidden="true" className="h-8 w-full" />
      ))}
    </div>
  );
}

function CandidateRow({
  candidate,
  saving,
  pending,
  pendingText,
  onSelect,
}: {
  candidate: RepositoryCandidate;
  saving: boolean;
  pending: boolean;
  pendingText: string;
  onSelect: () => void;
}) {
  const { owner, name } = fullNameParts(candidate.fullName);
  return (
    <CommandItem
      value={candidate.githubId}
      onSelect={onSelect}
      aria-busy={saving || undefined}
      className="relative"
    >
      <PendingLabel pending={pending} pendingText={pendingText}>
        <span className="min-w-0 truncate">
          <span className="text-muted-foreground">{owner}</span>
          <span className="font-medium">{name}</span>
        </span>
      </PendingLabel>
      {candidate.isPrivate && (
        <span className="ml-auto shrink-0 rounded-sm border px-1.5 text-xs text-muted-foreground">
          非公開
        </span>
      )}
    </CommandItem>
  );
}

// 使い道ごとの、欄と一覧の文。
const PICKER_LABELS: Record<
  PickerPurpose,
  {
    readonly placeholder: string;
    readonly list: string;
    readonly pending: string;
  }
> = {
  work: {
    placeholder: "リポジトリを検索",
    list: "リポジトリの候補",
    pending: "登録中",
  },
  extension: {
    placeholder: "拡張リポジトリを検索",
    list: "拡張リポジトリの候補",
    pending: "結んでいます",
  },
};

/**
 * リポジトリを登録する欄。押すと、登録できるリポジトリの一覧が、下の行の上に重なって開く。
 *
 * 打った文字で `owner/name` を部分一致で絞る。↑ と ↓ で候補を移り、Enter で選び、Esc で閉じる(cmdk)。
 * 選ぶと、その場で登録する(`onChoose`)。保存中の表示は、選んだ行に出す。
 * 一覧の下の端の左に、最後に読んだ時刻を置き、右の端に「再読み込み」を置く。
 * 一覧の中を押しても、フォーカスは欄に残す。フォーカスが一覧の外へ出たら閉じる。
 * 読んでいる間の表示と、「再読み込み」の読んでいる表示は、待ちが少し続いたときだけ出す(`usePendingDelay`)。
 * `purpose` は候補の使い道で、作業するリポジトリの登録(`work`)にも、拡張リポジトリを結ぶこと(`extension`)にも使う。
 * 使い道ごとに、サーバーがもう一方に使われているリポジトリを除き、欄と一覧の文も替わる。
 */
export function RepositoryPicker({
  purpose,
  inputId,
  inputRef,
  value,
  onValueChange,
  open,
  onOpenChange,
  registered,
  choosing,
  saving,
  pending,
  invalid,
  describedBy,
  arrivalFocus,
  onChoose,
}: {
  purpose: PickerPurpose;
  inputId: string;
  inputRef: Ref<HTMLInputElement>;
  value: string;
  onValueChange: (value: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  registered: readonly {
    readonly fullName: string;
    readonly githubId: string | null;
  }[];
  choosing: string | undefined;
  saving: boolean;
  pending: boolean;
  invalid: boolean;
  describedBy: string | undefined;
  arrivalFocus: string | undefined;
  onChoose: (githubId: string) => void;
}) {
  const candidates = useRepositoryCandidates(purpose);
  const labels = PICKER_LABELS[purpose];
  const now = useMinuteClock(open);
  const listId = useId();
  // 選んでいる候補の ID。打つたびに先頭へ戻すため、cmdk に任せずに持つ。
  const [active, setActive] = useState("");
  const view = pickerView(candidates.state, registered, value, purpose);
  const { state } = candidates;
  const refreshing = state.kind === "loaded" && state.refreshing;
  const refreshPending = usePendingDelay(refreshing);
  const reduceMotion = usePrefersReducedMotion();
  // 閉じている間は数えない。開いた時から数え、覚えた一覧がすぐ返るときに、読んでいる間の表示を出さないため。
  const waitedLong = usePendingDelay(open && state.kind === "loading");
  const show = () => {
    if (open) return;
    onOpenChange(true);
    candidates.open();
  };

  return (
    <Command
      shouldFilter={false}
      // Ctrl + J、K、N、P は、欄の中の文字の操作に残す。
      vimBindings={false}
      value={active}
      onValueChange={setActive}
      className="relative h-auto overflow-visible rounded-none bg-transparent text-foreground"
      onKeyDown={(event) => {
        // 変換中の Esc は変換の取り消しに、↑ と ↓ は候補の選び替えに使うので、一覧の開け閉めに使わない。
        if (isComposing(event.nativeEvent)) return;
        if (event.key === "Escape" && open) {
          event.preventDefault();
          onOpenChange(false);
          return;
        }
        if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !open) {
          show();
        }
      }}
      onBlur={(event) => {
        // 一覧の中(「再読み込み」)へ移るときは、閉じない。
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ) {
          return;
        }
        onOpenChange(false);
      }}
    >
      {/* 作ったばかりのプロダクトの画面に着いたときだけ、この欄がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
      <PickerInput
        ref={inputRef}
        id={inputId}
        open={open}
        listId={listId}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          onValueChange(next);
          // 打つたびに、絞った後の先頭の候補を選ぶ。cmdk の Input を使わないので、cmdk はこれをしない。
          const nextView = pickerView(state, registered, next, purpose);
          setActive(
            nextView.kind === "items"
              ? (nextView.items[0]?.githubId ?? "")
              : "",
          );
          show();
        }}
        onPointerDown={show}
        placeholder={labels.placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        data-arrival-focus={arrivalFocus}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="done"
        className={INPUT_CLASS}
      />
      {open && (
        // 行を押し下げないよう、下の行の上に重ねて出す。押してもフォーカスを欄から外さない。
        <div
          id={listId}
          hidden={hidesPicker(view, waitedLong)}
          onMouseDown={(event) => event.preventDefault()}
          className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        >
          <CommandList label={labels.list}>
            {view.kind === "loading" && <LoadingRows />}
            {view.kind === "message" && (
              <p
                role="status"
                className="px-3 py-6 text-center text-sm text-pretty text-muted-foreground"
              >
                <Phrases text={view.text} />
              </p>
            )}
            {view.kind === "items" &&
              view.items.map((candidate) => (
                <CandidateRow
                  key={candidate.githubId}
                  candidate={candidate}
                  saving={saving && choosing === candidate.githubId}
                  pending={pending && choosing === candidate.githubId}
                  pendingText={labels.pending}
                  onSelect={() => onChoose(candidate.githubId)}
                />
              ))}
          </CommandList>
          {/* 最初に読めなかったときも「再読み込み」を置く。一覧を閉じて開き直さずに、やり直せるようにするため。理由の文は一覧の中に出す。 */}
          {state.kind !== "loading" && (
            // 「再読み込み」は右の端に置く。前の文の長さが替わっても(「5 分前に読みました」から「今読みました」)、押したボタンが動かないため。
            <div className="flex items-center gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
              {state.kind === "loaded" && (
                <span className="min-w-0">
                  {state.refreshFailure ??
                    readAtText(state.list.fetchedAt, now)}
                </span>
              )}
              {/* 包む側の控えめな文字の色を受け継がないよう、文字の色を決める。 */}
              <Button
                asChild
                variant="outline"
                size="xs"
                className={cn(
                  "relative ml-auto shrink-0 text-foreground",
                  MOTION_BUTTON_TRANSITION,
                )}
              >
                <m.button
                  type="button"
                  onClick={candidates.refresh}
                  aria-busy={refreshing || undefined}
                  {...tapMotion(reduceMotion)}
                >
                  <PendingLabel
                    pending={refreshPending}
                    pendingText="読み込み中"
                  >
                    <RotateCwIcon
                      aria-hidden="true"
                      className="size-3 text-muted-foreground"
                    />
                    再読み込み
                  </PendingLabel>
                </m.button>
              </Button>
            </div>
          )}
        </div>
      )}
    </Command>
  );
}
