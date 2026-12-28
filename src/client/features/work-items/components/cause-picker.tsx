import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { type Ref, useId, useState } from "react";

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { Skeleton } from "@/client/components/ui/skeleton";
import {
  type CauseCandidateState,
  useCauseCandidates,
} from "@/client/features/work-items/hooks/use-cause-candidates";
import { SELECT_TRIGGER_CLASS } from "@/client/features/work-items/lib/select-trigger-class";
import {
  CAUSE_FINISHED_LIMIT,
  type CauseChoice,
  causeSearchText,
  initialCauseRow,
  matchesCauseSearch,
  toCauseChoice,
  withChosenCause,
} from "@/client/features/work-items/lib/work-item-cause";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// 選ばないことを表す、一覧の行の値。「なし」と打つと、この行が当たる。
const NONE_VALUE = "なし";

// 一覧の高さの上限。行は 2rem なので、8行と、続きがあると分かるよう、9行目の半分を見せる。
// 引き金が画面の下の方にあると、一覧は上に開く。高くすると、上の欄を覆ってしまう。
const LIST_MAX_HEIGHT = "max-h-[17.25rem]";

// 候補の行。スマホの面では、指で押せる高さ(44px)にする。
const ROW = "gap-2 max-md:min-h-11 max-md:px-3 max-md:text-[15px]";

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

// 番号とタイトルで、タスクを指す。番号を先に置き、長いタイトルは切る。
function ChoiceText({ choice }: { choice: CauseChoice }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {workItemRef(choice.number)}
      </span>
      <span className="min-w-0 truncate">{choice.title}</span>
    </span>
  );
}

/**
 * 原因のタスクを選ぶ、検索の欄と一覧。選択欄のポップオーバー(`CausePicker`)と、スマホの面が使う。
 *
 * 打った文字は、番号とタイトルと状態に部分一致する(`matchesCauseSearch`)。↑ と ↓ で候補を移り、Enter で選ぶ(cmdk)。
 * 終わった新しいタスクを先に出し、先頭に「なし」を置く。「なし」は、打った文字で絞ると隠れる。選ぶと結びを外す。
 * 選んでいるタスクが一覧にないとき(古い終わったタスク)は、その行を「なし」の次に足す。状態は知らないので、状態は出さない。
 * 一覧が読めるまでの間は、速く読めたときに何も出ないよう、少し待ってから読んでいる表示を出す(`usePendingDelay`)。
 * 開くたびに作り直すこと。打った文字と、選んだ行を、開くたびに始めからにするため。
 *
 * @param id 一覧の ID。
 * @param state 候補を読む状態(`useCauseCandidates`)。
 * @param value 選んでいるタスク。選んでいなければ null。
 * @param onChoose 選んだときに呼ぶ。「なし」を選んだときは null を渡す。
 * @param listClassName 一覧の高さの上限。
 */
export function CauseList({
  id,
  state,
  value,
  onChoose,
  listClassName,
}: {
  id: string;
  state: CauseCandidateState;
  value: CauseChoice | null;
  onChoose: (cause: CauseChoice | null) => void;
  listClassName: string;
}) {
  const waitedLong = usePendingDelay(state.kind === "loading");
  // 選んでいるタスクが一覧にないときは、その行を足す(`withChosenCause`)。
  const rows =
    state.kind === "loaded" ? withChosenCause(state.items, value) : undefined;
  // cmdk の選んだ行。開いたときに、選んでいるタスクの行か、選んでいなければ「なし」の行にする(`initialCauseRow`)。
  // 決めるのは、開くたびに1度だけである。開いたとき、前の一覧が残っていればその場で、なければ最初の読み込みが終わったときに決める。
  // 裏の読み直しで一覧が入れ替わっても、選んだ行は動かさない。打った文字で隠れた行も、選んだ行にしない。
  const [active, setActive] = useState("");
  const [search, setSearch] = useState("");
  const [activeSettled, setActiveSettled] = useState(false);
  // 描いている最中に決める(effect では遅い)。cmdk は、行が入った直後に、選んだ行が空なら先頭の行を選ぶので、その前に値を渡しておく。
  if (!activeSettled && rows !== undefined) {
    setActiveSettled(true);
    // 読み込みの間に打っていたら、cmdk が絞った先頭の行を選んでいるので、そのままにする。
    if (search === "") setActive(initialCauseRow(rows, value, NONE_VALUE));
  }
  // 行は状態も持つが、入力が持つ形(番号とタイトルまで)にそろえて渡す。
  const choose = (cause: CauseChoice | null) => onChoose(toCauseChoice(cause));

  return (
    <Command
      filter={matchesCauseSearch}
      value={active}
      onValueChange={setActive}
      // Ctrl + J、K、N、P は、欄の中の文字の操作に残す。
      vimBindings={false}
      className="bg-transparent"
    >
      <CommandInput
        placeholder="番号かタイトルで探す"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList id={id} label="原因のタスクの候補" className={listClassName}>
        {state.kind === "loading" && waitedLong && <LoadingRows />}
        {state.kind === "failed" && (
          <p
            role="status"
            className="px-3 py-6 text-center text-sm text-pretty text-muted-foreground"
          >
            一覧を読み込めませんでした。開き直してください。
          </p>
        )}
        {rows !== undefined && (
          <>
            <CommandEmpty>該当するタスクがありません。</CommandEmpty>
            <CommandItem
              value={NONE_VALUE}
              onSelect={() => choose(null)}
              className={ROW}
            >
              <span className="min-w-0 flex-1 text-muted-foreground">なし</span>
              <CheckIcon
                aria-hidden="true"
                className={cn("size-4", value !== null && "opacity-0")}
              />
              {value === null && <span className="sr-only">選択中</span>}
            </CommandItem>
            {rows.map((candidate) => (
              <CommandItem
                key={candidate.id}
                value={causeSearchText(candidate)}
                onSelect={() => choose(candidate)}
                className={ROW}
              >
                <ChoiceText choice={candidate} />
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {candidate.status === undefined
                    ? null
                    : STATUS_LABELS[candidate.status]}
                </span>
                <CheckIcon
                  aria-hidden="true"
                  className={cn(
                    "size-4",
                    value?.id !== candidate.id && "opacity-0",
                  )}
                />
                {value?.id === candidate.id && (
                  <span className="sr-only">選択中</span>
                )}
              </CommandItem>
            ))}
          </>
        )}
      </CommandList>
      {state.kind === "loaded" && state.hasMore && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          終わったタスクは、新しい{CAUSE_FINISHED_LIMIT}件まで出します。
        </p>
      )}
    </Command>
  );
}

/**
 * 不具合のタスクの原因のタスクを、実装のタスク(機能、不具合、改善)から1つ選ぶ。
 *
 * 数が増えるので、種別のようなボタンの並びにも、検索のない選択欄にもしない。押すと、検索の欄のある一覧(`CauseList`)が、引き金の下に開く。
 * Esc で閉じる。一覧は、開くたびに読む(`useCauseCandidates`)。一覧の高さには上限があり、越えた分は流す。
 * 引き金は、選んだタスクの番号とタイトルを出す。長いタイトルは、引き金の幅で切る。
 *
 * @param ref 引き金。エラーのときに、フォーカスを移す先。
 * @param id 引き金の ID。欄の名前の `label` が指す。
 * @param value 選んでいるタスク。選んでいなければ null。
 * @param onChange 選んだときに呼ぶ。「なし」を選んだときは null を渡す。
 * @param selfId 編集しているタスクの ID。候補から除く。追加のときは undefined。
 * @param errorId 欄のエラーの文の ID。
 */
export function CausePicker({
  ref,
  id,
  value,
  onChange,
  selfId,
  errorId,
}: {
  ref: Ref<HTMLButtonElement>;
  id: string;
  value: CauseChoice | null;
  onChange: (cause: CauseChoice | null) => void;
  selfId: string | undefined;
  errorId: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const candidates = useCauseCandidates(selfId);
  // 開いた回数。一覧を、開くたびに作り直す鍵に使う。
  const [round, setRound] = useState(0);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setRound((count) => count + 1);
          candidates.load();
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={ref}
          id={id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-describedby={errorId}
          aria-invalid={errorId !== undefined || undefined}
          className={SELECT_TRIGGER_CLASS}
        >
          {value === null ? (
            <span className="text-muted-foreground">なし</span>
          ) : (
            <ChoiceText choice={value} />
          )}
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground opacity-50"
          />
        </button>
      </PopoverTrigger>
      {/* 一覧は、ダイアログの外に描かれる。ダイアログの流れの固定には、Radix が、入れ子のポップオーバーを例外として扱うので、一覧の中をホイールで流せる(react-dialog 1.3 の `branchNodes`)。 */}
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) p-0"
        onEscapeKeyDown={(event) => {
          // 変換を取り消す Esc で、一覧を閉じない。
          if (isComposing(event)) event.preventDefault();
        }}
      >
        <CauseList
          key={round}
          id={listId}
          state={candidates.state}
          value={value}
          onChoose={(cause) => {
            onChange(cause);
            setOpen(false);
          }}
          listClassName={LIST_MAX_HEIGHT}
        />
      </PopoverContent>
    </Popover>
  );
}
