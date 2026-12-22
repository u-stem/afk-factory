import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { ja } from "react-day-picker/locale/ja";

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
 * 時刻の欄。日を選ぶまでは直せず、その理由を欄の下に添える。
 *
 * 直せるようになっても、理由の文の場所は空けておく。日を選んだときに、ポップオーバーの高さが変わり、カレンダーが動かないようにするため。
 * 途中まで消すと、ブラウザは値を空にする。前の時刻を保ち、欄を離れたときに、その時刻を欄へ戻す。
 * 打っている途中の欄を書き換えないよう、値は React に持たせず、外から変わったときだけ欄へ書く。
 */
function TimeInput({
  id,
  time,
  onChange,
  onDone,
}: {
  id: string;
  time: string;
  onChange: (time: string) => void;
  onDone: () => void;
}) {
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
    <div className="border-t px-3 py-2.5">
      <div className="flex items-center gap-3">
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
      </div>
      <p
        id={noteId}
        className={cn(
          "pt-2 text-[13px] text-muted-foreground",
          !locked && "invisible",
        )}
      >
        日を選ぶと、時刻を直せます。
      </p>
    </div>
  );
}

/**
 * 開始日時を選ぶポップオーバーの中身。上から、候補と、1か月のカレンダーと、時刻の欄を積む。
 *
 * 候補は、選ぶと付けて閉じる(`onDone`)。日と時刻は、選ぶたびに付け、閉じない。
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
              "max-sm:min-h-11",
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
        className="tabular-nums [--cell-size:--spacing(9)] max-sm:[--cell-size:--spacing(11)]"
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
      />
    </div>
  );
}
