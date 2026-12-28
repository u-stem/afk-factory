import { CheckIcon } from "lucide-react";
import { useState } from "react";

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import { Skeleton } from "@/client/components/ui/skeleton";
import type { CauseCandidateState } from "@/client/features/work-items/hooks/use-cause-candidates";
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
import { cn } from "@/client/lib/utils";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// 選ばないことを表す、一覧の行の値。「なし」と打つと、この行が当たる。
const NONE_VALUE = "なし";

// 候補の行。スマホの面では、指で押せる高さ(44px)にする。
const ROW = "gap-2 max-md:min-h-11 max-md:px-3 max-md:text-read";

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
 * 原因のタスクを選ぶ、検索の欄と一覧。札の隣に開く面(`FieldMenu`)と、スマホの面が使う。
 *
 * 数が増えるので、種別のような、検索のない並びにはしない。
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
