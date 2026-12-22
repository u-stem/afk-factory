import { CalendarClockIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import type { StartAfterElement } from "@/client/features/work-items/hooks/use-form-elements";
import { cn } from "@/client/lib/utils";
import { FIELD_LABELS } from "@/shared/work-item-labels";

// 年を4桁に限る。上限を書かないと、Chrome は年を6桁まで受け、4桁を打っても、月へ移らないため。
const MAX_INPUT = "9999-12-31T23:59";

/**
 * 開始日時の欄。付けていない間は、付けるボタン1つだけを出し、押すと、日時の入力と、消すボタンに替わる。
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
  const invalid = error !== undefined;
  const describedBy = invalid ? errorId : undefined;
  const collapsed = value === "" && last !== "opened";
  return (
    <div className={cn("pt-4", !collapsed && "max-lg:pb-6")}>
      {collapsed ? (
        <Button
          ref={elementRef}
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2.5 h-9 text-muted-foreground"
          autoFocus={last === "removed"}
          aria-describedby={describedBy}
          onClick={() => setLast("opened")}
        >
          <CalendarClockIcon aria-hidden="true" />
          開始日時を付ける
        </Button>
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
