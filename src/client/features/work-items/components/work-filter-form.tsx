import { type ReactNode, useId, useState } from "react";
import { ja } from "react-day-picker/locale/ja";

import { FieldError } from "@/client/components/form-feedback";
import { Button } from "@/client/components/ui/button";
import { Calendar } from "@/client/components/ui/calendar";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import type { WorkFilterControl } from "@/client/features/work-items/hooks/use-work-filter";
import {
  type FilterDayField,
  type FilterFormField,
  readCondition,
  withCondition,
  withoutField,
} from "@/client/features/work-items/lib/work-filter";
import {
  type DayRange,
  periodCondition,
  periodIn,
  readCost,
} from "@/client/features/work-items/lib/work-filter-form";
import { FILTER_FIELD_LABELS } from "@/client/features/work-items/lib/work-filter-text";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";

type FormProps = {
  control: WorkFilterControl;
  /** 条件を決めた後に、欄を出している面を閉じる。 */
  onDone: () => void;
  /** 決めるボタンの左に置くもの。 */
  cancel?: ReactNode;
};

function FormFrame({
  onSubmit,
  cancel,
  children,
}: {
  onSubmit: () => void;
  cancel: ReactNode;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <div className="flex justify-end gap-2">
        {cancel}
        <Button type="submit" className="max-md:h-11 max-md:flex-1">
          絞り込む
        </Button>
      </div>
    </form>
  );
}

function TitleForm({ control: { filter, change }, onDone, cancel }: FormProps) {
  const id = useId();
  const current = filter.find((one) => one.field === "title");
  const [text, setText] = useState(current?.text ?? "");
  return (
    <FormFrame
      cancel={cancel}
      onSubmit={() => {
        const condition = readCondition({ field: "title", text });
        // 空にして決めたら、条件を外す。
        change(
          condition === undefined
            ? withoutField(filter, "title")
            : withCondition(filter, condition),
        );
        onDone();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>タイトルに含む言葉</Label>
        <Input
          id={id}
          value={text}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
      </div>
    </FormFrame>
  );
}

function CostForm({ control: { filter, change }, onDone, cancel }: FormProps) {
  const id = useId();
  const current = filter.find((one) => one.field === "cost");
  const [min, setMin] = useState(String(current?.min ?? ""));
  const [max, setMax] = useState(String(current?.max ?? ""));
  const [refused, setRefused] = useState(false);
  const errorId = `${id}-error`;
  return (
    <FormFrame
      cancel={cancel}
      onSubmit={() => {
        const reading = readCost(min, max);
        if (!reading.ok && reading.reason === "invalid") {
          setRefused(true);
          return;
        }
        change(
          reading.ok
            ? withCondition(filter, reading.condition)
            : withoutField(filter, "cost"),
        );
        onDone();
      }}
    >
      <div>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ["min", "下限（ドル）", min, setMin],
              ["max", "上限（ドル）", max, setMax],
            ] as const
          ).map(([name, label, value, setValue]) => (
            <div key={name} className="grid gap-2">
              <Label htmlFor={`${id}-${name}`}>{label}</Label>
              <Input
                id={`${id}-${name}`}
                value={value}
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={refused || undefined}
                aria-describedby={refused ? errorId : undefined}
                onChange={(event) => {
                  setRefused(false);
                  setValue(event.target.value);
                }}
              />
            </div>
          ))}
        </div>
        <FieldError
          id={errorId}
          message={
            refused ? "0以上の数で、下限を上限以下にしてください。" : undefined
          }
        />
      </div>
    </FormFrame>
  );
}

function PeriodForm({
  field,
  control: { filter, change },
  onDone,
  cancel,
}: FormProps & { field: FilterDayField }) {
  const [range, setRange] = useState<DayRange | undefined>(() =>
    periodIn(filter, field),
  );
  const [today] = useState(() => new Date());
  return (
    <FormFrame
      cancel={cancel}
      onSubmit={() => {
        const condition = periodCondition(field, range);
        change(
          condition === undefined
            ? withoutField(filter, field)
            : withCondition(filter, condition),
        );
        onDone();
      }}
    >
      <Calendar
        mode="range"
        locale={ja}
        selected={range}
        onSelect={setRange}
        defaultMonth={range?.from ?? today}
        disabled={{ after: today }}
        // 月を替えても高さを変えないよう、いつも6週を出す。
        fixedWeeks
        className="mx-auto bg-transparent p-0 tabular-nums [--cell-size:--spacing(9)] max-md:[--cell-size:--spacing(11)]"
      />
    </FormFrame>
  );
}

/** 値を打つか、日を選んで決める条件の欄。広い幅のダイアログと、スマホの幅の面が使う。 */
export function WorkFilterForm({
  field,
  ...props
}: FormProps & { field: FilterFormField }) {
  switch (field) {
    case "title":
      return <TitleForm {...props} />;
    case "cost":
      return <CostForm {...props} />;
    case "finished":
    case "created":
      return <PeriodForm field={field} {...props} />;
  }
}

/** 値を打つ条件のダイアログ。広い幅の、メニューと札から開く。 */
export function WorkFilterDialog({ control }: { control: WorkFilterControl }) {
  const {
    field,
    dialog: { open, setOpen, restoreFocus, discardFocusReturn },
  } = control.form;
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: () => {},
    restoreFocus,
    discardFocusReturn,
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="sm:max-w-sm"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          markUnmounted();
          returnFocusAfterClose();
        }}
      >
        <DialogTitle>{FILTER_FIELD_LABELS[field]}で絞り込む</DialogTitle>
        <WorkFilterForm
          field={field}
          control={control}
          onDone={() => setOpen(false)}
          cancel={
            <DialogClose asChild>
              <Button type="button" variant="outline">
                キャンセル
              </Button>
            </DialogClose>
          }
        />
      </DialogContent>
    </Dialog>
  );
}
