import { CalendarClockIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { Button, buttonVariants } from "@/client/components/ui/button";
import { Label } from "@/client/components/ui/label";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { StartAfterPicker } from "@/client/features/work-items/components/start-after-picker";
import { SELECT_TRIGGER_CLASS } from "@/client/features/work-items/lib/select-trigger-class";
import { startAfterLabel } from "@/client/features/work-items/lib/start-after-day";
import { cn } from "@/client/lib/utils";
import { FIELD_LABELS } from "@/shared/work-item-labels";

/**
 * 開始日時の欄。付けていない間は、付けるボタン1つだけを出し、付けると、日時を出す引き金と、消すボタンに替わる。
 *
 * どちらを押しても、同じポップオーバー(`StartAfterPicker`)が開く。
 * 値は、この端末の時間帯の日時(`startAfterInputOf`)で、空の文字列は、付けていないことを表す。
 * 引き金は、付けても消しても、同じ要素のまま見た目だけを替える。開いたまま日を選んでも、フォーカスの戻り先を失わないため。
 * ポップオーバーの位置は、引き金ではなく、欄の行に合わせる。日を選んで欄の名前が現れても、ポップオーバーが横へ動かないようにするため。
 * 狭い幅では、本文の最後の欄なので、引き金の下に、エラーの文が入る余白を持つ(`pb-6` と `scroll-mb-12`)。
 * エラーの文はフォーカスを移した後に伸びるので、余白がないと、固定したフッターの下に隠れる。
 * 引き金の幅と、狭い幅での詰めた余白は、いちばん長い日時(`2027年12月23日（木） 21:00`)が省かれずに入る大きさにする。
 */
export function StartAfterField({
  id,
  value,
  onChange,
  elementRef,
  error,
  errorId,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  elementRef: (element: HTMLButtonElement | null) => void;
  error: string | undefined;
  errorId: string;
}) {
  const [open, setOpen] = useState(false);
  // 開いた時の時刻。開くたびに、中身を作り直す鍵にも使う。
  const [openedAt, setOpenedAt] = useState(() => new Date());
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const isSet = value !== "";
  const invalid = error !== undefined;

  const changeOpen = (next: boolean) => {
    if (next) {
      setOpenedAt(new Date());
    } else if (content.current?.contains(document.activeElement)) {
      // 閉じる動きを待たずに移す。その間に保存して断られたときに、エラーの欄へ移ったフォーカスを奪わないため。
      trigger.current?.focus();
    }
    setOpen(next);
  };

  return (
    <div className={cn("pt-4", isSet && "max-lg:pb-6")}>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverAnchor asChild>
          <div className="flex items-center gap-2 max-sm:gap-1">
            {isSet && (
              <Label htmlFor={id} className="mr-1 shrink-0">
                {FIELD_LABELS.startAfter}
              </Label>
            )}
            <PopoverTrigger asChild>
              <button
                id={id}
                ref={(element) => {
                  trigger.current = element;
                  elementRef(element);
                }}
                type="button"
                role={isSet ? "combobox" : undefined}
                aria-invalid={(isSet && invalid) || undefined}
                aria-describedby={invalid ? errorId : undefined}
                className={
                  isSet
                    ? cn(
                        SELECT_TRIGGER_CLASS,
                        "w-64 scroll-mb-12 tabular-nums max-sm:flex-1 max-sm:px-2",
                      )
                    : cn(
                        buttonVariants({ variant: "ghost", size: "sm" }),
                        "-ml-2.5 h-9 text-muted-foreground",
                      )
                }
              >
                {isSet ? (
                  <>
                    <span className="truncate">
                      {startAfterLabel(value, new Date())}
                    </span>
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground opacity-50"
                    />
                  </>
                ) : (
                  <>
                    <CalendarClockIcon aria-hidden="true" />
                    開始日時を付ける
                  </>
                )}
              </button>
            </PopoverTrigger>
            {isSet && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="開始日時を消す"
                className="shrink-0 text-muted-foreground"
                onClick={() => {
                  onChange("");
                  trigger.current?.focus();
                }}
              >
                <XIcon />
              </Button>
            )}
          </div>
        </PopoverAnchor>
        <PopoverContent
          ref={content}
          align="start"
          collisionPadding={8}
          aria-label="開始日時を選ぶ"
          // 低い画面では、入りきらない分を、中で流す。
          className="max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
          onOpenAutoFocus={(event) => {
            // 付いているときは、選んである日から始める。付いていないときは、先頭の候補から始める(Radix の既定)。
            const day = content.current?.querySelector<HTMLElement>(
              '[data-selected="true"] button:not(:disabled)',
            );
            if (day == null) return;
            event.preventDefault();
            day.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // 何もない所を押して閉じたときは、フォーカスが、引き金を含む箱(body かダイアログ)に落ちている。
            // そうでなければ、もう引き金か、押したほかの欄にある。
            const active = document.activeElement;
            if (active === null || active.contains(trigger.current)) {
              trigger.current?.focus();
            }
          }}
          onKeyDown={(event) => {
            // ポップオーバーのキーは、React の木をたどって、フォームにも届く。
            // 開いている間の保存のショートカットは、押した所の操作だけにする。選ぶ前の値で、保存してしまわないため。
            if (!open || event.key !== "Enter") return;
            event.stopPropagation();
            // 修飾キーを押した Enter では、ブラウザはボタンを押したことにしない。
            if (
              (event.metaKey || event.ctrlKey) &&
              event.target instanceof HTMLButtonElement
            ) {
              event.preventDefault();
              event.target.click();
            }
          }}
        >
          <StartAfterPicker
            key={openedAt.getTime()}
            value={value}
            now={openedAt}
            onChange={(next) => {
              // 閉じる動きの間は、もう選ばせない。
              if (open) onChange(next);
            }}
            onDone={() => changeOpen(false)}
          />
        </PopoverContent>
      </Popover>
      <FieldError id={errorId} message={error} />
    </div>
  );
}
