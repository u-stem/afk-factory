import { ChevronDownIcon, ListFilterIcon, PlusIcon, XIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ComponentProps, Ref } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Button } from "@/client/components/ui/button";
import { WorkFilterDialog } from "@/client/features/work-items/components/work-filter-form";
import {
  FilterConditionItems,
  FilterEntry,
  FilterFieldItems,
  FilterMenuItems,
} from "@/client/features/work-items/components/work-filter-menu";
import { WorkFilterSheet } from "@/client/features/work-items/components/work-filter-sheet";
import type { WorkFilterControl } from "@/client/features/work-items/hooks/use-work-filter";
import {
  defaultFilterOf,
  type FilterCondition,
  isSameFilter,
} from "@/client/features/work-items/lib/work-filter";
import {
  conditionText,
  filterButtonText,
  showsConditions,
} from "@/client/features/work-items/lib/work-filter-text";
import { EASE_OUT } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * フィルターの入口。見出しの行の右端に置く。
 *
 * 初めの絞り方のままなら控えめな色にし、変えてあればアクセント色にする。並んでいるものがすべてでないことを、見落とさないようにするため。
 */
export function WorkFilterButton({ control }: { control: WorkFilterControl }) {
  const { filter, view, buttonRef, sheet } = control;
  const narrowed =
    filter.length > 0 && !isSameFilter(filter, defaultFilterOf(view));
  return (
    <>
      <FilterEntry
        control={control}
        align="end"
        openSheet={() => sheet.show("root")}
        trigger={
          <Button
            ref={buttonRef}
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              "-mr-2 shrink-0 px-2 text-[13px] font-normal has-[>svg]:px-2 max-md:h-11 max-md:text-[15px] md:mt-0.5",
              narrowed
                ? "text-primary-text hover:text-primary-text"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ListFilterIcon aria-hidden="true" />
            {/* 「作業」や「すべて」だけでは、押すと何が起きるか分からないので、読み上げでは、フィルターであることも言う。 */}
            <span className="sr-only">フィルター: </span>
            {filterButtonText(filter, view)}
            <ChevronDownIcon aria-hidden="true" className="opacity-60" />
          </Button>
        }
      >
        {(ask) => <FilterMenuItems control={control} ask={ask} />}
      </FilterEntry>
      <WorkFilterDialog control={control} />
      <WorkFilterSheet control={control} />
    </>
  );
}

const CHIP =
  "inline-flex h-7 max-w-full min-w-0 items-center rounded-md border text-[13px] max-md:h-9 max-md:rounded-lg max-md:text-[15px]";

// 条件の札の、押すと値を変える所。
function ChipButton({
  condition,
  control,
  ...props
}: {
  condition: FilterCondition;
  control: WorkFilterControl;
} & ComponentProps<"button"> & { ref?: Ref<HTMLButtonElement> }) {
  const { name, value } = conditionText(
    condition,
    control.products,
    new Date(),
  );
  return (
    <button
      type="button"
      {...props}
      className="flex h-full min-w-0 items-center gap-1.5 rounded-l-[inherit] pl-2.5 outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-accent"
    >
      {name !== undefined && (
        <span className="shrink-0 text-muted-foreground">{name}</span>
      )}
      <span className="truncate pr-1 font-medium">{value}</span>
    </button>
  );
}

function ConditionChip({
  condition,
  control,
}: {
  condition: FilterCondition;
  control: WorkFilterControl;
}) {
  const { field } = condition;
  const { name, value } = conditionText(
    condition,
    control.products,
    new Date(),
  );
  const chip = <ChipButton condition={condition} control={control} />;
  return (
    <div className={CHIP}>
      <FilterEntry
        control={control}
        align="start"
        openSheet={() => control.sheet.show(field)}
        // 打って決める条件は、メニューを挟まずに、欄を開く。
        form={field === "title" || field === "cost" ? field : undefined}
        trigger={chip}
      >
        {(ask) =>
          field === "title" || field === "cost" ? null : (
            <FilterFieldItems field={field} control={control} ask={ask} />
          )
        }
      </FilterEntry>
      <button
        type="button"
        aria-label={`${name === undefined ? value : `${name} ${value}`} を外す`}
        onClick={() => control.remove(field)}
        className="grid h-full w-7 shrink-0 place-items-center rounded-r-[inherit] text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:w-9"
      >
        <XIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}

/**
 * 絞っている条件の並び。見出しの下に置く。
 *
 * 何も絞っていないときと、「作業」のときは出さない。入口のボタンの名前だけで分かるためである。
 */
export function WorkFilterChips({ control }: { control: WorkFilterControl }) {
  const { filter, sheet } = control;
  return (
    <AnimatePresence initial={false}>
      {showsConditions(filter) && (
        <HeightReveal>
          <m.div
            exit={{ opacity: 0, transition: { duration: 0.1, ease: EASE_OUT } }}
            role="group"
            aria-label="絞り込みの条件"
            className="flex flex-wrap items-center gap-2 pt-3"
          >
            {filter.map((condition) => (
              <ConditionChip
                key={condition.field}
                condition={condition}
                control={control}
              />
            ))}
            <FilterEntry
              control={control}
              align="start"
              openSheet={() => sheet.show("root")}
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-[13px] font-normal text-muted-foreground has-[>svg]:px-2 max-md:h-9 max-md:text-[15px]"
                >
                  <PlusIcon aria-hidden="true" className="size-3.5" />
                  条件
                </Button>
              }
            >
              {(ask) => <FilterConditionItems control={control} ask={ask} />}
            </FilterEntry>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={control.clear}
              className="-mr-2 ml-auto h-7 px-2 text-[13px] font-normal text-muted-foreground max-md:h-9 max-md:text-[15px]"
            >
              クリア
            </Button>
          </m.div>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
