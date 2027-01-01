import { type ReactElement, useEffect, useId, useRef } from "react";

import { TextParts } from "@/client/components/text-parts";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { CauseList } from "@/client/features/work-items/components/cause-list";
import { ChoiceMark } from "@/client/features/work-items/components/choice-mark";
import { StartAfterPicker } from "@/client/features/work-items/components/start-after-picker";
import { useCauseCandidates } from "@/client/features/work-items/hooks/use-cause-candidates";
import { useChipPanel } from "@/client/features/work-items/hooks/use-chip-panel";
import type { ComposerField } from "@/client/features/work-items/lib/composer-chips";
import {
  type ChoiceField,
  type FieldChoice,
  fieldChoicesOf,
  UNDECIDED_KEY,
} from "@/client/features/work-items/lib/field-choices";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { isComposing } from "@/client/lib/keyboard";

type PanelProps = {
  inputs: WorkItemInputs;
  /** 引き金にする札。 */
  children: ReactElement;
};

// 続けて選べるよう、選んでもメニューを閉じない。
function keepOpen(event: Event): void {
  event.preventDefault();
}

function ChoiceContent({ choice }: { choice: FieldChoice }) {
  return (
    <>
      <ChoiceMark mark={choice.mark} place="select" className="size-4" />
      <span className="grid min-w-0">
        <span
          className={
            choice.key === UNDECIDED_KEY
              ? "truncate text-muted-foreground"
              : "truncate"
          }
        >
          {choice.label}
        </span>
        {choice.note !== undefined && (
          <span className="text-note text-muted-foreground">{choice.note}</span>
        )}
      </span>
    </>
  );
}

// 選んであるものから始める。矢印のキーで、その隣へ移れるようにするため。
// メニューは、開くと自分でフォーカスを受けるか、先頭の行へ移す。その後で移す。
// 先に移すと、ダイアログが、外へ出たフォーカスとして引き戻す。
function StartAtChosen() {
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const menu = place.current?.closest<HTMLElement>('[role="menu"]');
    const listening = new AbortController();
    menu?.addEventListener(
      "focusin",
      () =>
        queueMicrotask(() =>
          menu
            .querySelector<HTMLElement>(
              '[role="menuitemradio"][aria-checked="true"]',
            )
            ?.focus(),
        ),
      { once: true, signal: listening.signal },
    );
    return () => listening.abort();
  }, []);
  return <span ref={place} hidden />;
}

function ChoiceMenu({
  field,
  inputs,
  children,
}: PanelProps & { field: ChoiceField }) {
  const noteId = useId();
  const { open, openedAt, onOpenChange, trigger, content } = useChipPanel();
  const { multiple, choices, note } = fieldChoicesOf(field, inputs);
  return (
    // ほかの札を押したら、1回で、そちらを開く。
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger ref={trigger} asChild>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        key={openedAt.getTime()}
        {...content}
        align="start"
        collisionPadding={8}
        className="max-w-80 min-w-56"
        aria-describedby={note === undefined ? undefined : noteId}
      >
        {multiple ? (
          choices.map((choice) => (
            <DropdownMenuCheckboxItem
              key={choice.key}
              checked={choice.checked}
              onSelect={keepOpen}
              onCheckedChange={choice.choose}
            >
              <ChoiceContent choice={choice} />
            </DropdownMenuCheckboxItem>
          ))
        ) : (
          <DropdownMenuRadioGroup
            value={choices.find(({ checked }) => checked)?.key ?? ""}
          >
            <StartAtChosen />
            {choices.map((choice) => (
              <DropdownMenuRadioItem
                key={choice.key}
                value={choice.key}
                disabled={choice.disabled}
                onSelect={choice.choose}
              >
                <ChoiceContent choice={choice} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
        {note !== undefined && (
          <p
            id={noteId}
            // 注記の長さで、メニューを広げない。
            className="mt-1 w-0 min-w-full border-t border-border px-2 pt-2 pb-1 text-note text-pretty text-muted-foreground"
          >
            <TextParts parts={note} />
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CausePanel({ inputs, children }: PanelProps) {
  const listId = useId();
  const { open, openedAt, onOpenChange, trigger, content } = useChipPanel();
  const candidates = useCauseCandidates(inputs.causedByOwnerId);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // 一覧は、開くたびに読む。
        if (next) candidates.load();
        onOpenChange(next);
      }}
    >
      <PopoverTrigger ref={trigger} asChild>
        {children}
      </PopoverTrigger>
      {/* 一覧は、ダイアログの外に描かれる。ダイアログの流れの固定には、Radix が、入れ子のポップオーバーを例外として扱うので、一覧の中をホイールで流せる(react-dialog 1.3 の `branchNodes`)。 */}
      <PopoverContent
        key={openedAt.getTime()}
        {...content}
        align="start"
        collisionPadding={8}
        aria-label="原因のタスクを選ぶ"
        className="w-96 p-0"
        onEscapeKeyDown={(event) => {
          // 変換を取り消す Esc で、一覧を閉じない。
          if (isComposing(event)) event.preventDefault();
        }}
      >
        <CauseList
          id={listId}
          state={candidates.state}
          value={inputs.values.causedBy}
          onChoose={(cause) => {
            inputs.onCausedByChange(cause);
            onOpenChange(false);
          }}
          // 行は 2rem なので、8行と、続きがあると分かるよう、9行目の半分を見せる。
          listClassName="max-h-[17.25rem]"
        />
      </PopoverContent>
    </Popover>
  );
}

function StartAfterPanel({ inputs, children }: PanelProps) {
  const { open, openedAt, onOpenChange, trigger, content } = useChipPanel();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger ref={trigger} asChild>
        {children}
      </PopoverTrigger>
      <PopoverContent
        key={openedAt.getTime()}
        {...content}
        align="start"
        collisionPadding={8}
        aria-label="開始日時を選ぶ"
        // 低い画面では、入りきらない分を、中で流す。
        className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
        onOpenAutoFocus={(event) => {
          // 付いているときは、選んである日から始める。付いていないときは、先頭の候補から始める(Radix の既定)。
          const day = content.ref.current?.querySelector<HTMLElement>(
            '[data-selected="true"] button:not(:disabled)',
          );
          if (day == null) return;
          event.preventDefault();
          day.focus({ preventScroll: true });
        }}
      >
        <StartAfterPicker
          value={inputs.values.startAfter}
          // 候補と、選べる日は、開いている間は変えない。
          now={openedAt}
          onChange={(next) => {
            // 閉じる動きの間は、もう選ばせない。
            if (open) inputs.onStartAfterChange(next);
          }}
          onDone={() => onOpenChange(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * 札を押すと、その隣に開く、欄を選ぶメニューか面。スマホでない幅で使う。
 *
 * 中身は、スマホの面(`ComposerSheets`)と同じものを選ばせる。
 *
 * @param field 選ぶ欄。画像は、面を開かずにファイルを選ぶので、含まない。
 * @param children 引き金にする札。
 */
export function FieldMenu({
  field,
  ...props
}: PanelProps & { field: Exclude<ComposerField, "images"> }) {
  if (field === "causedBy") return <CausePanel {...props} />;
  if (field === "startAfter") return <StartAfterPanel {...props} />;
  return <ChoiceMenu field={field} {...props} />;
}
