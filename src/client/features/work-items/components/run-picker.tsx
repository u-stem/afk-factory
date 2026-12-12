import { useId } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { logRunOptions } from "@/client/features/work-items/lib/work-log";

/**
 * 作業ログのタブの、回を選ぶ欄。選べる回が2つ以上あるときに出す。
 *
 * 見える名前の札は置かない。欄の文字(「2 回目 · 成功」)が、何の欄かを自分で言うため。
 * 読み上げの名前は、その文字そのものにする。
 * 札だけの名前(「回」)にすると、見える文字が名前に入らなくなる。
 * 名前は、値の要素(`SelectValue`)を `aria-labelledby` で指して付ける。
 * Radix の引き金は `role="combobox"` のボタンで、内容から名前を作る保証がないため。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param acceptedAttempt 人が変更不要で完了にした止まりの、実行の回(`acceptedStopAttemptOf`)。なければ undefined。
 * @param value 選んでいる実行の ID。
 * @param onSelect 回を選んだときに、実行の ID を渡す。
 */
export function RunPicker({
  runs,
  acceptedAttempt,
  value,
  onSelect,
}: {
  runs: readonly Pick<Run, "id" | "attempt" | "result" | "inputRequest">[];
  acceptedAttempt: number | undefined;
  value: string;
  onSelect: (runId: string) => void;
}) {
  const valueId = useId();
  return (
    <div className="mb-4">
      <Select value={value} onValueChange={onSelect}>
        <SelectTrigger size="sm" aria-labelledby={valueId} className="min-w-40">
          <SelectValue id={valueId} />
        </SelectTrigger>
        <SelectContent>
          {logRunOptions(runs, acceptedAttempt).map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
