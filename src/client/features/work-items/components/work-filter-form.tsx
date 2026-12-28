import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ja } from "react-day-picker/locale/ja";

import { FieldError, FormAlert } from "@/client/components/form-feedback";
import { PendingLabel } from "@/client/components/pending-label";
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
import type { SavedFilterFailure } from "@/client/features/work-items/api/saved-filters-api";
import type { WorkFilterControl } from "@/client/features/work-items/hooks/use-work-filter";
import { savedFilterFailureMessages } from "@/client/features/work-items/lib/saved-filter";
import {
  type FilterDayField,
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
import {
  type FilterFormPage,
  filterFormTitle,
} from "@/client/features/work-items/lib/work-filter-menu";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { useSaveState } from "@/client/hooks/use-save-state";
import type { SingleFieldMessages } from "@/client/lib/form-errors";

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
  submit = "絞り込む",
  children,
}: {
  onSubmit: () => void;
  cancel: ReactNode;
  /** 決めるボタンの中身。 */
  submit?: ReactNode;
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
          {submit}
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

// 保存したフィルターの名前の欄。保存を終えてから閉じ、断られたら、入力を残したまま理由を出す。
function NameForm({
  initial,
  save,
  onDone,
  cancel,
}: {
  initial: string;
  save: (name: string) => Promise<SavedFilterFailure | undefined>;
  onDone: () => void;
  cancel: ReactNode;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initial);
  const [messages, setMessages] = useState<SingleFieldMessages>({
    field: undefined,
    form: undefined,
  });
  const state = useSaveState(true);
  // 保存の途中に閉じられたら、開き直した後の面を閉じないよう、終わりを伝えない。
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const submit = async () => {
    if (state.isSaving()) return;
    state.startSaving();
    const failure = await save(name);
    state.stopSaving();
    if (!mounted.current) return;
    if (failure === undefined) {
      onDone();
      return;
    }
    setMessages(savedFilterFailureMessages(failure));
    state.countFailure();
    input.current?.focus();
  };
  const errorId = `${id}-error`;
  const invalid = messages.field !== undefined;
  return (
    <FormFrame
      cancel={cancel}
      submit={
        <PendingLabel pending={state.pending} pendingText="保存中">
          保存
        </PendingLabel>
      }
      onSubmit={() => {
        void submit();
      }}
    >
      <div>
        <div className="grid gap-2">
          <Label htmlFor={id}>名前</Label>
          <Input
            id={id}
            ref={input}
            value={name}
            autoComplete="off"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <FieldError id={errorId} message={messages.field} />
        <div className="text-[13px]">
          <FormAlert message={messages.form} failures={state.failures} />
        </div>
      </div>
    </FormFrame>
  );
}

/** 値か名前を打つか、日を選んで決める段の欄。広い幅のダイアログと、スマホの幅の面が使う。 */
export function WorkFilterForm({
  page,
  ...props
}: FormProps & { page: FilterFormPage }) {
  const { saved } = props.control;
  switch (page) {
    case "title":
      return <TitleForm {...props} />;
    case "cost":
      return <CostForm {...props} />;
    case "finished-period":
      return <PeriodForm field="finished" {...props} />;
    case "created-period":
      return <PeriodForm field="created" {...props} />;
    case "save":
      return (
        <NameForm
          initial=""
          save={saved.saveAs}
          onDone={props.onDone}
          cancel={props.cancel}
        />
      );
    case "rename":
      return (
        <NameForm
          initial={saved.managed?.name ?? ""}
          save={saved.rename}
          onDone={props.onDone}
          cancel={props.cancel}
        />
      );
  }
}

/** 値か名前を打つダイアログ。広い幅の、メニューと札から開く。 */
export function WorkFilterDialog({ control }: { control: WorkFilterControl }) {
  const {
    page,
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
        <DialogTitle>{filterFormTitle(page)}</DialogTitle>
        <WorkFilterForm
          page={page}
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
