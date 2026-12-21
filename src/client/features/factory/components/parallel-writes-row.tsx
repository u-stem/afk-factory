import { useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import {
  PARALLEL_WRITES_OPTIONS,
  type ParallelWritesChoice,
  parseParallelWrites,
} from "@/client/features/factory/lib/parallel-writes";

/**
 * 「同じリポジトリで書く数」の行。選択欄で選び、選んだらすぐ保存する(`useFactoryChoice`)。
 *
 * 保存の扱いと選択欄の見た目は、「同時に進める数」の行と同じである。
 *
 * @param current ルートの loader が読んだ、今の値。
 */
export function ParallelWritesRow({
  current,
}: {
  current: ParallelWritesChoice;
}) {
  const titleId = useId();
  const writes = useFactoryChoice(
    current,
    "同じリポジトリで書く数を変えられませんでした。もう一度お試しください。",
    (next) => ({ parallelWrites: next }),
  );

  return (
    <SettingRow
      labelId={titleId}
      title="同じリポジトリで書く数"
      description="同じリポジトリで、同時に PR を書き換える作業の数です。同時に進める数を超えては進めません。"
    >
      <div className="min-w-0">
        <Select
          value={String(writes.value)}
          onValueChange={(next) => {
            const choice = parseParallelWrites(next);
            if (choice !== undefined) void writes.setValue(choice);
          }}
        >
          <SelectTrigger aria-labelledby={titleId} className="w-full sm:w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PARALLEL_WRITES_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={String(option.value)}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </SettingRow>
  );
}
