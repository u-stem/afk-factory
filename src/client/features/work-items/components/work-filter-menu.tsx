import { Slot } from "radix-ui";
import { type ReactElement, type ReactNode, useRef } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import type { WorkFilterControl } from "@/client/features/work-items/hooks/use-work-filter";
import {
  choiceIn,
  type FilterChoiceField,
  type FilterDayField,
  type FilterField,
  type FilterFlagField,
  type FilterFormField,
  flagIn,
  isSameFilter,
  toggleChoice,
  withChoice,
  withCondition,
  withoutField,
  WORK_ONLY,
} from "@/client/features/work-items/lib/work-filter";
import {
  FILTER_MENU_FLAGS,
  filterMenuOf,
  offeredFlag,
} from "@/client/features/work-items/lib/work-filter-menu";
import {
  ALL_FILTER_NAME,
  conditionText,
  FILTER_EXCEPT_TEXT,
  FILTER_FIELD_LABELS,
  FILTER_FLAG_TEXTS,
  FILTER_PERIOD_TEXT,
  FILTER_WITHIN_DAYS,
  type FilterNamedField,
  filterOptionsOf,
  withinText,
  WORK_FILTER_NAME,
} from "@/client/features/work-items/lib/work-filter-text";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";

type Ask = (field: FilterFormField) => void;

// 続けて選べるよう、選んでもメニューを閉じない。
function keepOpen(event: Event): void {
  event.preventDefault();
}

// 値を並べて選ぶ条件の中身。
function ChoiceItems({
  field,
  control,
}: {
  field: FilterChoiceField;
  control: WorkFilterControl;
}) {
  const { filter, change } = control;
  const { values, not } = choiceIn(filter, field);
  return (
    <>
      {filterOptionsOf(field, control).map((option) => (
        <DropdownMenuCheckboxItem
          key={option.label}
          checked={option.values.every((value) => values.includes(value))}
          onSelect={keepOpen}
          onCheckedChange={() =>
            change(toggleChoice(filter, field, option.values))
          }
        >
          {option.label}
        </DropdownMenuCheckboxItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem
        checked={not}
        disabled={values.length === 0}
        onSelect={keepOpen}
        onCheckedChange={() => change(withChoice(filter, field, values, !not))}
      >
        {FILTER_EXCEPT_TEXT}
      </DropdownMenuCheckboxItem>
    </>
  );
}

// 日で絞る条件の中身。
function DayItems({
  field,
  control: { filter, change },
  ask,
}: {
  field: FilterDayField;
  control: WorkFilterControl;
  ask: Ask;
}) {
  const chosen = filter.find((one) => one.field === field);
  const within =
    chosen !== undefined && "within" in chosen ? chosen.within : undefined;
  return (
    <>
      <DropdownMenuRadioGroup value={String(within)}>
        {FILTER_WITHIN_DAYS.map((days) => (
          <DropdownMenuRadioItem
            key={days}
            value={String(days)}
            onSelect={() =>
              change(withCondition(filter, { field, within: days }))
            }
          >
            {withinText(days)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem inset onSelect={() => ask(field)}>
        {FILTER_PERIOD_TEXT}
      </DropdownMenuItem>
    </>
  );
}

// はいかいいえの条件の、札から開く中身。
function FlagItems({
  field,
  control: { filter, change },
}: {
  field: FilterFlagField;
  control: WorkFilterControl;
}) {
  const { yes, no } = FILTER_FLAG_TEXTS[field];
  return (
    <DropdownMenuRadioGroup value={String(flagIn(filter, field))}>
      {([true, false] as const).map((is) => (
        <DropdownMenuRadioItem
          key={String(is)}
          value={String(is)}
          onSelect={() => change(withCondition(filter, { field, is }))}
        >
          {is ? yes : no}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** 条件の名前から、値を選ぶ中身を描く。打って決める条件(タイトルと費用)は、中身を持たない。 */
export function FilterFieldItems({
  field,
  control,
  ask,
}: {
  field: Exclude<FilterField, "title" | "cost">;
  control: WorkFilterControl;
  ask: Ask;
}) {
  switch (field) {
    case "finished":
    case "created":
      return <DayItems field={field} control={control} ask={ask} />;
    case "kind":
    case "product":
    case "status":
    case "source":
    case "risk":
    case "documents":
    case "repository":
      return <ChoiceItems field={field} control={control} />;
    default:
      return <FlagItems field={field} control={control} />;
  }
}

// 条件の1行。右に、今選んであるものを添える。
function FieldRow({
  field,
  control,
  ask,
}: {
  field: FilterNamedField;
  control: WorkFilterControl;
  ask: Ask;
}) {
  const condition = control.filter.find((one) => one.field === field);
  const label = (
    <>
      {FILTER_FIELD_LABELS[field]}
      {condition !== undefined && (
        <span className="ml-auto max-w-32 truncate pl-3 text-[13px] text-muted-foreground">
          {conditionText(condition, control.products, new Date()).value}
        </span>
      )}
    </>
  );
  if (field === "title" || field === "cost") {
    return (
      <DropdownMenuItem onSelect={() => ask(field)}>{label}</DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={condition && "[&>svg]:ml-0"}>
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto">
          <FilterFieldItems field={field} control={control} ask={ask} />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

/** 条件の並び。先に出す条件と、「その他」。 */
export function FilterConditionItems({
  control,
  ask,
}: {
  control: WorkFilterControl;
  ask: Ask;
}) {
  const { filter, change } = control;
  const { first, more } = filterMenuOf(control);
  return (
    <>
      {first.map((field) => (
        <FieldRow key={field} field={field} control={control} ask={ask} />
      ))}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>その他</DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) min-w-56 overflow-y-auto">
            {more.map((field) => (
              <FieldRow key={field} field={field} control={control} ask={ask} />
            ))}
            <DropdownMenuSeparator />
            {FILTER_MENU_FLAGS.map((field) => {
              const offered = offeredFlag(field);
              const checked = flagIn(filter, field) === offered;
              return (
                <DropdownMenuCheckboxItem
                  key={field}
                  checked={checked}
                  onSelect={keepOpen}
                  onCheckedChange={() =>
                    change(
                      checked
                        ? withoutField(filter, field)
                        : withCondition(filter, { field, is: offered }),
                    )
                  }
                >
                  {FILTER_FLAG_TEXTS[field][offered ? "yes" : "no"]}
                </DropdownMenuCheckboxItem>
              );
            })}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
    </>
  );
}

// 「作業」と「すべて」。
function PresetItems({
  control: { filter, change },
}: {
  control: WorkFilterControl;
}) {
  return (
    <DropdownMenuRadioGroup
      value={
        filter.length === 0
          ? "all"
          : isSameFilter(filter, WORK_ONLY)
            ? "work"
            : ""
      }
    >
      <DropdownMenuRadioItem value="work" onSelect={() => change(WORK_ONLY)}>
        {WORK_FILTER_NAME}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="all" onSelect={() => change([])}>
        {ALL_FILTER_NAME}
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}

/**
 * フィルターの入口。広い幅ではメニューを開き、スマホの幅では、下から出る面を開く。
 *
 * 値を打つ条件を選んだら、メニューが閉じ終えて、フォーカスが入口へ戻ってから、ダイアログを開く。
 * ダイアログを閉じたときに、入口へ戻れるようにするためである。
 *
 * @param trigger 入口のボタン。
 * @param openSheet スマホの幅で、面を開く関数。
 * @param form 広い幅で、メニューの代わりに欄を開くなら、その条件。
 * @param children メニューの中身。
 */
export function FilterEntry({
  control,
  trigger,
  openSheet,
  align,
  form,
  children,
}: {
  control: WorkFilterControl;
  trigger: ReactElement;
  openSheet: () => void;
  align: "start" | "end";
  form?: FilterFormField | undefined;
  children: (ask: Ask) => ReactNode;
}) {
  const onPhone = usePhoneWidth();
  const asked = useRef<FilterFormField>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  if (onPhone || form !== undefined) {
    return (
      <Slot.Root
        aria-haspopup="dialog"
        onClick={
          onPhone || form === undefined
            ? openSheet
            : () => control.form.show(form)
        }
      >
        {trigger}
      </Slot.Root>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger ref={button} asChild>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="min-w-60"
        onCloseAutoFocus={(event) => {
          const field = asked.current;
          asked.current = undefined;
          if (field === undefined) return;
          // 開く前の要素を入口にするため、フォーカスを戻してから開く。
          event.preventDefault();
          button.current?.focus();
          control.form.show(field);
        }}
      >
        {children((field) => {
          asked.current = field;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 入口のメニューの中身。 */
export function FilterMenuItems({
  control,
  ask,
}: {
  control: WorkFilterControl;
  ask: Ask;
}) {
  return (
    <>
      <PresetItems control={control} />
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        条件で絞り込む
      </DropdownMenuLabel>
      <FilterConditionItems control={control} ask={ask} />
    </>
  );
}
