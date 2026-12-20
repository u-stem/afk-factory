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
  PARALLEL_RUNS_OPTIONS,
  type ParallelRunsChoice,
  parseParallelRuns,
} from "@/client/features/factory/lib/parallel-runs";

/**
 * 「同時に進める数」の行。選択欄で選び、選んだらすぐ保存する(`useFactoryChoice`)。
 *
 * 保存の扱いと選択欄の見た目は、「レビューの書き方」の行と同じである。
 * 下げても、動いている実行は止めない。空くまで、新しい実行を始めないだけなので、行には書かない。
 *
 * @param current ルートの loader が読んだ、今の値。
 */
export function ParallelRunsRow({ current }: { current: ParallelRunsChoice }) {
  const titleId = useId();
  const runs = useFactoryChoice(
    current,
    "同時に進める数を変えられませんでした。もう一度お試しください。",
    (next) => ({ parallelRuns: next }),
  );

  return (
    <SettingRow
      labelId={titleId}
      title="同時に進める数"
      description="同じリポジトリの PR を書き換える作業は、いつも1件ずつ進めます。"
    >
      <div className="min-w-0">
        <Select
          value={String(runs.value)}
          onValueChange={(next) => {
            const choice = parseParallelRuns(next);
            if (choice !== undefined) void runs.setValue(choice);
          }}
        >
          <SelectTrigger aria-labelledby={titleId} className="w-full sm:w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PARALLEL_RUNS_OPTIONS.map((option) => (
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
