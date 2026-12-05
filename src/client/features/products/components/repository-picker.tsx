import {
  type ComponentProps,
  type Ref,
  useCallback,
  useId,
  useState,
} from "react";

import { PendingLabel } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import {
  Command,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import { Skeleton } from "@/client/components/ui/skeleton";
import type { RepositoryCandidate } from "@/client/features/products/api/products-api";
import { useRepositoryCandidates } from "@/client/features/products/hooks/use-repository-candidates";
import {
  activeOptionId,
  fullNameParts,
  hidesPicker,
  pickerView,
  readAtText,
} from "@/client/features/products/lib/repository-picker";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";

// 欄の見た目。`components/ui/input.tsx` の Input と同じにする。欄は、cmdk の選択を結ぶ自前の input で、Input の部品を使えないため。
const INPUT_CLASS = cn(
  "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none md:text-sm",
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
  activeId,
  ...props
}: ComponentProps<"input"> & {
  open: boolean;
  listId: string;
  /** 選んでいる候補の行の ID(`activeOptionId`)。読み上げのために、欄に結ぶ。 */
  activeId: string | undefined;
}) {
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
  onSelect,
  onOptionId,
}: {
  candidate: RepositoryCandidate;
  saving: boolean;
  pending: boolean;
  onSelect: () => void;
  onOptionId: (githubId: string, optionId: string | undefined) => void;
}) {
  const { owner, name } = fullNameParts(candidate.fullName);
  const { githubId } = candidate;
  // cmdk が行に振った DOM の ID を知らせる。cmdk は ID を自分で決め、渡した ID を使わないため。
  // 描き直しのたびに知らせ直さないよう、関数を保つ。
  const reportId = useCallback(
    (element: HTMLDivElement | null) => {
      onOptionId(githubId, element?.id);
    },
    [githubId, onOptionId],
  );
  return (
    <CommandItem
      ref={reportId}
      value={candidate.githubId}
      onSelect={onSelect}
      aria-busy={saving || undefined}
      className="relative"
    >
      <PendingLabel pending={pending}>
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

/**
 * リポジトリを登録する欄。押すと、登録できるリポジトリの一覧が、下の行の上に重なって開く。
 *
 * 打った文字で `owner/name` を部分一致で絞る。↑ と ↓ で候補を移り、Enter で選び、Esc で閉じる(cmdk)。
 * 選ぶと、その場で登録する(`onChoose`)。保存中の表示は、選んだ行に出す。
 * 一覧の下の端に、最後に読んだ時刻と「読み直す」を置く。
 * 一覧の中を押しても、フォーカスは欄に残す。フォーカスが一覧の外へ出たら閉じる。
 * 読んでいる間の表示と、「読み直す」の読んでいる表示は、待ちが少し続いたときだけ出す(`usePendingDelay`)。
 */
export function RepositoryPicker({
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
  const candidates = useRepositoryCandidates();
  const now = useMinuteClock(open);
  const listId = useId();
  // 選んでいる候補の ID。打つたびに先頭へ戻すため、cmdk に任せずに持つ。
  const [active, setActive] = useState("");
  // 候補の ID から、cmdk が行に振った DOM の ID への対応。欄の `aria-activedescendant` に使う。
  const [optionIds, setOptionIds] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const setOptionId = useCallback(
    (githubId: string, optionId: string | undefined) => {
      setOptionIds((current) => {
        if (current.get(githubId) === optionId) return current;
        const next = new Map(current);
        if (optionId === undefined) next.delete(githubId);
        else next.set(githubId, optionId);
        return next;
      });
    },
    [],
  );
  const view = pickerView(candidates.state, registered, value);
  const { state } = candidates;
  const refreshing = state.kind === "loaded" && state.refreshing;
  const refreshPending = usePendingDelay(refreshing);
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
        // 一覧の中(「読み直す」)へ移るときは、閉じない。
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
        activeId={activeOptionId({ open, view, active, optionIds })}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          onValueChange(next);
          // 打つたびに、絞った後の先頭の候補を選ぶ。cmdk の Input を使わないので、cmdk はこれをしない。
          const nextView = pickerView(state, registered, next);
          setActive(
            nextView.kind === "items"
              ? (nextView.items[0]?.githubId ?? "")
              : "",
          );
          show();
        }}
        onPointerDown={show}
        placeholder="リポジトリを検索"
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
          <CommandList label="リポジトリの候補">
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
                  onSelect={() => onChoose(candidate.githubId)}
                  onOptionId={setOptionId}
                />
              ))}
          </CommandList>
          {/* 最初に読めなかったときも「読み直す」を置く。一覧を閉じて開き直さずに、やり直せるようにするため。理由の文は一覧の中に出す。 */}
          {state.kind !== "loading" && (
            <div className="flex items-center gap-1.5 border-t px-3 py-2 text-xs text-muted-foreground">
              {state.kind === "loaded" && (
                <>
                  <span>
                    {state.refreshFailure ??
                      readAtText(state.list.fetchedAt, now)}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <button
                type="button"
                onClick={candidates.refresh}
                aria-busy={refreshing || undefined}
                className="relative rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <PendingLabel pending={refreshPending}>読み直す</PendingLabel>
              </button>
            </div>
          )}
        </div>
      )}
    </Command>
  );
}
