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
  PARALLEL_DOCKER_RUNS_OPTIONS,
  type ParallelDockerRunsChoice,
  parseParallelDockerRuns,
} from "@/client/features/factory/lib/parallel-docker-runs";

/**
 * 「Docker を使う作業の数」の行。選択欄で選び、選んだらすぐ保存する(`useFactoryChoice`)。
 *
 * 保存の扱いと選択欄の見た目は、「同時に進める数」の行と同じである。
 *
 * @param current ルートの loader が読んだ、今の値。
 */
export function ParallelDockerRunsRow({
  current,
}: {
  current: ParallelDockerRunsChoice;
}) {
  const titleId = useId();
  const runs = useFactoryChoice(
    current,
    "Docker を使う作業の数を変えられませんでした。もう一度試してください。",
    (next) => ({ parallelDockerRuns: next }),
  );

  return (
    <SettingRow
      labelId={titleId}
      title="Docker を使う作業の数"
      description="Docker を使うリポジトリで、同時に進める作業の数です。作業ごとに VM を1台使い、2件にすると1台のメモリが半分になります。同時に進める数を超えては進めません。"
    >
      <Select
        value={String(runs.value)}
        onValueChange={(next) => {
          const choice = parseParallelDockerRuns(next);
          if (choice !== undefined) void runs.setValue(choice);
        }}
      >
        <SelectTrigger aria-labelledby={titleId} className="w-full @xl:w-52">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PARALLEL_DOCKER_RUNS_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={String(option.value)}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
