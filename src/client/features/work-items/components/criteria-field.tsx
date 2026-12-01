import { PlusIcon, XIcon } from "lucide-react";
import type { KeyboardEvent } from "react";
import { useId } from "react";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import {
  canAddRow,
  type CriterionRow,
} from "@/client/features/work-items/hooks/add-form";
import {
  criterionKeyAction,
  isComposing,
} from "@/client/features/work-items/hooks/keyboard";
import type { FormElements } from "@/client/features/work-items/hooks/use-add-work-item-form";
import { cn } from "@/client/lib/utils";

/**
 * 受け入れ条件を 1 行ずつ書く欄。
 *
 * Enter で下に行を足し、空の行の Backspace でその行を消す。
 */
export function CriteriaField({
  rows,
  countError,
  rowErrors,
  elements,
  onChangeRow,
  onInsertRow,
  onDeleteRow,
  onAddRow,
}: {
  rows: readonly CriterionRow[];
  countError: string | undefined;
  rowErrors: Readonly<Record<string, string>>;
  elements: FormElements;
  onChangeRow: (rowId: string, text: string) => void;
  onInsertRow: (index: number) => void;
  onDeleteRow: (index: number) => void;
  onAddRow: () => void;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const countErrorId = `${id}-count-error`;
  const removable = rows.length > 1;

  // 件数のエラーでは、フォーカスが最初の行へ移る。読み上げに伝わるよう、最初の行にも結ぶ。
  const describedByFor = (
    index: number,
    error: string | undefined,
    errorId: string,
  ) => {
    const ids = [
      index === 0 && countError !== undefined ? countErrorId : undefined,
      error === undefined ? undefined : errorId,
    ].filter((value) => value !== undefined);
    return ids.length === 0 ? undefined : ids.join(" ");
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    row: CriterionRow,
    index: number,
  ) => {
    const native = event.nativeEvent;
    // フォームの暗黙の送信を止める。変換中の Enter は、IME に任せる。
    if (event.key === "Enter" && !isComposing(native)) event.preventDefault();
    const action = criterionKeyAction(native, {
      text: row.text,
      rowCount: rows.length,
    });
    if (action === "insert") onInsertRow(index);
    if (action === "remove") {
      // 移った先の行の文字を消さないよう、Backspace の既定の動きを止める。
      event.preventDefault();
      onDeleteRow(index);
    }
  };

  return (
    <div
      ref={(element) => {
        elements.criteria = element;
      }}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={countError === undefined ? undefined : countErrorId}
      className="grid gap-2"
    >
      <span id={labelId} className="text-sm leading-none font-medium">
        受け入れ条件
      </span>
      {countError !== undefined && (
        <p id={countErrorId} className="text-[13px] text-destructive">
          {countError}
        </p>
      )}
      <ol className="grid gap-2">
        {rows.map((row, index) => {
          const error = rowErrors[row.id];
          const errorId = `${id}-${row.id}-error`;
          const number = index + 1;
          return (
            <li key={row.id} className="grid gap-1.5">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="w-4 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums"
                >
                  {number}
                </span>
                <Input
                  ref={(input) => {
                    if (input !== null) elements.rows.set(row.id, input);
                    return () => {
                      elements.rows.delete(row.id);
                    };
                  }}
                  aria-label={`条件 ${number}`}
                  aria-invalid={error !== undefined || undefined}
                  aria-describedby={describedByFor(index, error, errorId)}
                  value={row.text}
                  onChange={(event) => onChangeRow(row.id, event.target.value)}
                  onKeyDown={(event) => handleKeyDown(event, row, index)}
                  enterKeyHint="next"
                  autoComplete="off"
                  placeholder={
                    index === 0
                      ? "例: メールのリンクから再設定できる"
                      : undefined
                  }
                />
                {/* 1 行だけのときは隠す。場所は空けておき、2 行目ができたときに入力欄の幅を変えない。 */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`条件 ${number} を削除`}
                  onClick={() => onDeleteRow(index)}
                  className={cn(
                    "shrink-0 text-muted-foreground",
                    !removable && "invisible",
                  )}
                >
                  <XIcon />
                </Button>
              </div>
              {error !== undefined && (
                <p id={errorId} className="ml-6 text-[13px] text-destructive">
                  {error}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onAddRow}
        disabled={!canAddRow(rows)}
        className="ml-4 w-fit text-muted-foreground"
      >
        <PlusIcon />
        条件を追加
      </Button>
    </div>
  );
}
