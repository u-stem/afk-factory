import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { ja } from "react-day-picker/locale/ja";

import { Button } from "@/client/components/ui/button";
import { Calendar } from "@/client/components/ui/calendar";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { startAfterChoices } from "@/client/features/work-items/lib/start-after-choices";
import {
  pickDay,
  selectableDays,
  startAfterDate,
  timeOf,
  withTime,
} from "@/client/features/work-items/lib/start-after-day";
import { startAfterInputOf } from "@/client/features/work-items/lib/start-after-input";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";

// ブラウザが時刻の一覧を開くキー。一覧は出さないので、打たれても何もしない。
function opensTimeList(event: KeyboardEvent): boolean {
  return (
    event.key === " " ||
    event.key === "F4" ||
    (event.key === "ArrowDown" && event.altKey)
  );
}

/**
 * 時刻の欄。日を選ぶまでは直せず、その理由を欄の右に添える。
 *
 * 日を選んだ後は、同じ所に、開始日時を消すボタンを出す。
 * 理由は、欄の下ではなく右に置く。日を選んで文が消えても、ポップオーバーの高さが変わらず、空きも残らないようにするため。
 * 途中まで消すと、ブラウザは値を空にする。前の時刻を保ち、欄を離れたときに、その時刻を欄へ戻す。
 * 打っている途中の欄を書き換えないよう、値は React に持たせず、外から変わったときだけ欄へ書く。
 */
function TimeInput({
  id,
  time,
  onChange,
  onDone,
  onRemove,
}: {
  id: string;
  time: string;
  onChange: (time: string) => void;
  onDone: () => void;
  onRemove: () => void;
}) {
  // 消した後、閉じる動きの間に、日を選ぶ案内へ入れ替わって見えないようにする。
  const [removed, setRemoved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const locked = time === "";
  const showTime = () => {
    if (input.current !== null && input.current.value !== time) {
      input.current.value = time;
    }
  };
  useEffect(showTime, [time]);
  return (
    <div className="flex items-center gap-3 border-t px-3 py-2.5">
      <Label htmlFor={id}>時刻</Label>
      <Input
        ref={input}
        id={id}
        type="time"
        // disabled にはしない。Tab で止まり、直せない理由が読み上げられるようにするため。
        readOnly={locked}
        aria-disabled={locked || undefined}
        aria-describedby={locked ? noteId : undefined}
        defaultValue={time}
        className="w-28 tabular-nums aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [&::-webkit-calendar-picker-indicator]:hidden"
        onChange={(event) => onChange(event.target.value)}
        onBlur={showTime}
        onKeyDown={(event) => {
          if (opensTimeList(event)) event.preventDefault();
          if (event.key !== "Enter") return;
          // 閉じてフォーカスを移した引き金に、同じ Enter が届いて、開き直してしまわないようにする。
          event.preventDefault();
          onDone();
        }}
      />
      {locked && !removed ? (
        <p id={noteId} className="text-note text-muted-foreground">
          先に日を選択
        </p>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="開始日時を消す"
          className="ml-auto text-muted-foreground max-md:h-11 max-md:px-4 max-md:text-base"
          onClick={() => {
            setRemoved(true);
            onRemove();
          }}
        >
          消す
        </Button>
      )}
    </div>
  );
}

/**
 * 開始日時を選ぶ中身。札の隣に開く面(`FieldMenu`)と、スマホの面が使う。上から、候補と、1か月のカレンダーと、時刻の欄を積む。
 *
 * 候補は、選ぶと付けて閉じる(`onDone`)。日と時刻は、選ぶたびに付け、閉じない。消したときも閉じる。
 *
 * @param value 今の開始日時の値。付けていなければ空の文字列。
 * @param now 開いた時の時刻。候補と、選べる日は、開いている間は変えない。
 */
export function StartAfterPicker({
  value,
  now,
  onChange,
  onDone,
}: {
  value: string;
  now: Date;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const timeId = useId();
  const selected = startAfterDate(value);
  const { first, last } = selectableDays(now);
  const [month, setMonth] = useState(selected ?? first);
  return (
    <div>
      <div
        role="group"
        aria-label="候補"
        className="flex flex-col border-b p-1"
      >
        {startAfterChoices(now).map(({ label, at }) => (
          <button
            key={label}
            type="button"
            className={cn(
              "flex items-center justify-between gap-4 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden",
              "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground",
              "max-md:min-h-12 max-md:rounded-xl max-md:px-3 max-md:text-base",
            )}
            onClick={() => {
              onChange(startAfterInputOf(at.toISOString()));
              onDone();
            }}
          >
            {label}
            <span className="text-muted-foreground tabular-nums">
              {formatDateTime(at, now)}
            </span>
          </button>
        ))}
      </div>
      <Calendar
        mode="single"
        required
        locale={ja}
        selected={selected}
        onSelect={(day) => {
          onChange(pickDay(day, value, new Date()));
          // 前後の月の日を選んだら、その月へ移る。
          setMonth(day);
        }}
        month={month}
        onMonthChange={setMonth}
        startMonth={first}
        endMonth={last}
        disabled={[{ before: first }, { after: last }]}
        // 月を替えても高さを変えないよう、いつも6週を出す。
        fixedWeeks
        // 地は、置く面(ポップオーバーか、スマホの面)の色にする。スマホの幅では、面の幅に入る範囲で、指で押せる大きさ(44px)にする。
        className="bg-transparent tabular-nums [--cell-size:--spacing(9)] max-md:mx-auto max-md:[--cell-size:min(--spacing(11),calc((100vw-3.75rem)/7))]"
        classNames={{
          week: "mt-0.5 flex w-full",
          // 選んだ日は、ポインターを重ねても塗りを保つ。ダークでは、ボタンの重ねた色が勝つため。
          day_button:
            "data-[selected-single=true]:hover:bg-primary data-[selected-single=true]:hover:text-primary-foreground dark:data-[selected-single=true]:hover:bg-primary dark:data-[selected-single=true]:hover:text-primary-foreground",
          // 今日は塗らず、数字の下の点で示す。
          today:
            "[&_button]:after:absolute [&_button]:after:bottom-1 [&_button]:after:size-1 [&_button]:after:rounded-full [&_button]:after:bg-current",
        }}
      />
      <TimeInput
        id={timeId}
        time={timeOf(value)}
        onChange={(time) => {
          if (time !== "") onChange(withTime(value, time));
        }}
        onDone={onDone}
        onRemove={() => {
          onChange("");
          onDone();
        }}
      />
    </div>
  );
}
