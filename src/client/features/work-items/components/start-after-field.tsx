import { CalendarClockIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import type { StartAfterElement } from "@/client/features/work-items/hooks/use-form-elements";
import {
  startAfterChoices,
  tomorrowMorning,
} from "@/client/features/work-items/lib/start-after-choices";
import { startAfterInputOf } from "@/client/features/work-items/lib/start-after-input";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";
import { FIELD_LABELS } from "@/shared/work-item-labels";

// 年を4桁に限る。上限を書かないと、Chrome は年を6桁まで受け、4桁を打っても、月へ移らないため。
const MAX_INPUT = "9999-12-31T23:59";

/**
 * 開始日時を付けるボタンと、押すと出る、日時の候補のメニュー。
 *
 * 候補の日時は、メニューを開いた時に決める。開いている間は、時刻が進んでも変えない。
 * 日時は、選んだ時に `onPick` で渡す。メニューが閉じる動きの間に保存しても、選んだ日時で付くようにするため。
 * 入力に替えるのは、閉じ終えた時(`onPickSettled`)にする。先に替えると、引き金を失ったメニューが跳び、フォーカスも移せない。
 * `onPickSettled` には、入力へフォーカスを移してよいかを渡す。閉じる間の保存が断られ、エラーの欄へ移っていれば、奪わない。
 */
function StartAfterMenu({
  elementRef,
  autoFocus,
  describedBy,
  onPick,
  onPickSettled,
}: {
  elementRef: (element: StartAfterElement | null) => void;
  autoFocus: boolean;
  describedBy: string | undefined;
  onPick: (value: string) => void;
  onPickSettled: (takeFocus: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const picked = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pick = (at: Date) => {
    // 閉じる動きの間も項目はフォーカスを持つ。閉じ始めてからの選択は無視する(`MoreActionsMenu` と同じ)。
    if (!open) return;
    picked.current = true;
    onPick(startAfterInputOf(at.toISOString()));
  };
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next) setNow(new Date());
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={(element) => {
            trigger.current = element;
            elementRef(element);
          }}
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2.5 h-9 text-muted-foreground"
          autoFocus={autoFocus}
          aria-describedby={describedBy}
        >
          <CalendarClockIcon aria-hidden="true" />
          開始日時を付ける
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        onKeyDown={(event) => {
          // メニューのキーは、React の木をたどって、フォームにも届く。
          // 項目の上の保存のショートカットは、項目を選ぶだけにする。選ぶ前の値で、保存してしまわないため。
          if (open && event.key === "Enter") event.stopPropagation();
        }}
        onCloseAutoFocus={(event) => {
          if (!picked.current) return;
          picked.current = false;
          event.preventDefault();
          // ふだんは、項目が外れて、フォーカスは引き金を含む箱(body かダイアログ)にある。
          // 開始日時そのもののエラーでは、引き金にある。どちらでもなければ、ほかの欄へ移っている。
          const active = document.activeElement;
          onPickSettled(active === null || active.contains(trigger.current));
        }}
      >
        {startAfterChoices(now).map(({ label, at }) => (
          <DropdownMenuItem key={label} onSelect={() => pick(at)}>
            {label}
            <span className="ml-auto pl-6 text-muted-foreground tabular-nums">
              {formatDateTime(at, now)}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => pick(tomorrowMorning(now))}>
          日時を指定
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * 開始日時の欄。付けていない間は、付けるボタン1つだけを出し、メニューから選ぶと、日時の入力と、消すボタンに替わる。
 *
 * ブラウザの日時の入力は、年、月、日、時、分のそれぞれで Tab が止まる。付けない人の Tab を増やさないため、初めから出さない。
 * 入力の値は、この端末の時間帯の日時(`startAfterInputOf`)で、空の文字列は、付けていないことを表す。
 * ボタンと入力が入れ替わるときは、フォーカスも、押した場所に現れた要素へ移す。
 * 途中まで打った日時は、値が空のままになる。保存する側が、入力の `validity.badInput` で見分けて断る(`isStartAfterIncomplete`)。
 * 狭い幅では、本文の最後の欄なので、入力の下に、エラーの文が入る余白を持つ(`pb-6` と `scroll-mb-12`)。
 * エラーの文はフォーカスを移した後に伸びるので、余白がないと、固定したフッターの下に隠れる。
 * `elementRef` には、いま出ているほう(入力か、付けるボタン)を渡す。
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
  elementRef: (element: StartAfterElement | null) => void;
  error: string | undefined;
  errorId: string;
}) {
  // 人が、この欄で最後にしたこと。日時の一部を消すと値は空になるが、打っている途中の入力は、しまわない。
  const [last, setLast] = useState<"opened" | "removed">();
  // 候補を選んでから、メニューが閉じ終えるまで。値は入っているが、まだボタンを出しておく。
  const [settling, setSettling] = useState(false);
  const invalid = error !== undefined;
  const describedBy = invalid ? errorId : undefined;
  const collapsed = settling || (value === "" && last !== "opened");
  return (
    <div className={cn("pt-4", !collapsed && "max-lg:pb-6")}>
      {collapsed ? (
        <StartAfterMenu
          elementRef={elementRef}
          autoFocus={last === "removed"}
          describedBy={describedBy}
          onPick={(picked) => {
            setSettling(true);
            onChange(picked);
          }}
          onPickSettled={(takeFocus) => {
            setSettling(false);
            setLast(takeFocus ? "opened" : undefined);
          }}
        />
      ) : (
        <div className="flex items-center gap-2">
          <Label htmlFor={id} className="mr-1 shrink-0">
            {FIELD_LABELS.startAfter}
          </Label>
          <Input
            id={id}
            ref={elementRef}
            type="datetime-local"
            max={MAX_INPUT}
            className="w-56 min-w-0 scroll-mb-12 max-sm:flex-1"
            autoFocus={last === "opened"}
            value={value}
            onChange={(event) => {
              setLast("opened");
              onChange(event.target.value);
            }}
            onKeyDown={(event) => {
              // Enter で保存しない(フォームの暗黙の送信を止める)。タイトルの欄と同じである。
              if (event.key === "Enter") event.preventDefault();
            }}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="開始日時を消す"
            className="shrink-0 text-muted-foreground"
            onClick={() => {
              setLast("removed");
              onChange("");
            }}
          >
            <XIcon />
          </Button>
        </div>
      )}
      <FieldError id={errorId} message={error} />
    </div>
  );
}
