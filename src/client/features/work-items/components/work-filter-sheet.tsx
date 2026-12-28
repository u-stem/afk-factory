import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { WorkFilterForm } from "@/client/features/work-items/components/work-filter-form";
import type { WorkFilterControl } from "@/client/features/work-items/hooks/use-work-filter";
import {
  choiceIn,
  type FilterChoiceField,
  type FilterDayField,
  type FilterFlagField,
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
  FILTER_PAGE_BODIES,
  filterMenuOf,
  type FilterPageBody,
  filterPageTitle,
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
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const ROW =
  "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base outline-none active:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50";

function Rows({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid py-1.5">
      {label !== undefined && (
        <p
          aria-hidden="true"
          className="px-3 pb-1 text-[13px] text-muted-foreground"
        >
          {label}
        </p>
      )}
      {children}
    </div>
  );
}

// 選べる行。印は、右端に出す(iOS の、選ぶ一覧と同じ)。
function CheckRow({
  role,
  checked,
  disabled = false,
  onPress,
  children,
}: {
  role: "checkbox" | "radio";
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      disabled={disabled}
      onClick={onPress}
      className={cn(ROW, "justify-between disabled:opacity-50")}
    >
      <span className="min-w-0 truncate">{children}</span>
      <CheckIcon
        aria-hidden="true"
        className={cn(
          "size-5 shrink-0 text-primary-text",
          !checked && "invisible",
        )}
      />
    </button>
  );
}

// 次の段へ進む行。右に、今選んであるものを添える。
function PageRow({
  text,
  onPress,
  children,
}: {
  text?: string | undefined;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onPress} className={ROW}>
      <span className="shrink-0">{children}</span>
      <span className="ml-auto min-w-0 truncate text-[15px] text-muted-foreground">
        {text}
      </span>
      <ChevronRightIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
    </button>
  );
}

function FieldRow({
  field,
  control,
}: {
  field: FilterNamedField;
  control: WorkFilterControl;
}) {
  const condition = control.filter.find((one) => one.field === field);
  return (
    <PageRow
      text={
        condition &&
        conditionText(condition, control.products, new Date()).value
      }
      onPress={() => control.sheet.enter(field)}
    >
      {FILTER_FIELD_LABELS[field]}
    </PageRow>
  );
}

function RootPage({ control }: { control: WorkFilterControl }) {
  const { filter, change, sheet } = control;
  const pick = (next: typeof filter) => {
    change(next);
    sheet.close();
  };
  return (
    <>
      <Rows>
        <CheckRow
          role="radio"
          checked={isSameFilter(filter, WORK_ONLY)}
          onPress={() => pick(WORK_ONLY)}
        >
          {WORK_FILTER_NAME}
        </CheckRow>
        <CheckRow
          role="radio"
          checked={filter.length === 0}
          onPress={() => pick([])}
        >
          {ALL_FILTER_NAME}
        </CheckRow>
      </Rows>
      <Rows label="条件で絞り込む">
        {filterMenuOf(control).first.map((field) => (
          <FieldRow key={field} field={field} control={control} />
        ))}
        <PageRow onPress={() => sheet.enter("more")}>その他</PageRow>
      </Rows>
    </>
  );
}

function MorePage({ control }: { control: WorkFilterControl }) {
  const { filter, change } = control;
  return (
    <>
      <Rows>
        {filterMenuOf(control).more.map((field) => (
          <FieldRow key={field} field={field} control={control} />
        ))}
      </Rows>
      <Rows>
        {FILTER_MENU_FLAGS.map((field) => {
          const offered = offeredFlag(field);
          const checked = flagIn(filter, field) === offered;
          return (
            <CheckRow
              key={field}
              role="checkbox"
              checked={checked}
              onPress={() =>
                change(
                  checked
                    ? withoutField(filter, field)
                    : withCondition(filter, { field, is: offered }),
                )
              }
            >
              {FILTER_FLAG_TEXTS[field][offered ? "yes" : "no"]}
            </CheckRow>
          );
        })}
      </Rows>
    </>
  );
}

function ChoicePage({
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
      <Rows>
        {filterOptionsOf(field, control).map((option) => (
          <CheckRow
            key={option.label}
            role="checkbox"
            checked={option.values.every((value) => values.includes(value))}
            onPress={() => change(toggleChoice(filter, field, option.values))}
          >
            {option.label}
          </CheckRow>
        ))}
      </Rows>
      <Rows>
        <CheckRow
          role="checkbox"
          checked={not}
          disabled={values.length === 0}
          onPress={() => change(withChoice(filter, field, values, !not))}
        >
          {FILTER_EXCEPT_TEXT}
        </CheckRow>
      </Rows>
    </>
  );
}

function DayPage({
  field,
  control,
}: {
  field: FilterDayField;
  control: WorkFilterControl;
}) {
  const { filter, change, sheet } = control;
  const chosen = filter.find((one) => one.field === field);
  return (
    <>
      <Rows>
        {FILTER_WITHIN_DAYS.map((days) => (
          <CheckRow
            key={days}
            role="radio"
            checked={
              chosen !== undefined &&
              "within" in chosen &&
              chosen.within === days
            }
            onPress={() => {
              change(withCondition(filter, { field, within: days }));
              sheet.close();
            }}
          >
            {withinText(days)}
          </CheckRow>
        ))}
      </Rows>
      <Rows>
        <PageRow
          text={
            chosen !== undefined && !("within" in chosen)
              ? conditionText(chosen, control.products, new Date()).value
              : undefined
          }
          onPress={() => sheet.enter(`${field}-period`)}
        >
          {FILTER_PERIOD_TEXT}
        </PageRow>
      </Rows>
    </>
  );
}

function FlagPage({
  field,
  control: { filter, change, sheet },
}: {
  field: FilterFlagField;
  control: WorkFilterControl;
}) {
  const { yes, no } = FILTER_FLAG_TEXTS[field];
  return (
    <Rows>
      {([true, false] as const).map((is) => (
        <CheckRow
          key={String(is)}
          role="radio"
          checked={flagIn(filter, field) === is}
          onPress={() => {
            change(withCondition(filter, { field, is }));
            sheet.close();
          }}
        >
          {is ? yes : no}
        </CheckRow>
      ))}
    </Rows>
  );
}

function PageBody({
  body,
  control,
}: {
  body: FilterPageBody;
  control: WorkFilterControl;
}) {
  switch (body.kind) {
    case "root":
      return <RootPage control={control} />;
    case "more":
      return <MorePage control={control} />;
    case "choice":
      return <ChoicePage field={body.field} control={control} />;
    case "days":
      return <DayPage field={body.field} control={control} />;
    case "flag":
      return <FlagPage field={body.field} control={control} />;
    case "form":
      return (
        <div className="px-3 pt-2">
          <WorkFilterForm
            field={body.field}
            control={control}
            onDone={control.sheet.close}
          />
        </div>
      );
  }
}

/**
 * スマホの幅の、フィルターの面。条件を押すと、同じ面の中で、値を選ぶ段へ進む。
 *
 * 選ぶたびに、後ろの一覧へ当てる。決めるボタンは、値を打つ欄にだけ置く。
 * 段を替えても、面の高さは変えない。押した行の位置が、上下に跳ばないようにするためである。
 */
export function WorkFilterSheet({ control }: { control: WorkFilterControl }) {
  const { open, pages, back, close } = control.sheet;
  const page = pages.at(-1) ?? "root";
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={filterPageTitle(page)}
      onBack={pages.length > 1 ? back : undefined}
    >
      <m.div
        key={page}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.15, ease: EASE_OUT }}
        className="-mx-3 min-h-[min(60svh,30rem)]"
      >
        <PageBody body={FILTER_PAGE_BODIES[page]} control={control} />
      </m.div>
    </BottomSheet>
  );
}
