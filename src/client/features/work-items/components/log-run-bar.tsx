import type { ComponentProps } from "react";

import type { Run } from "@/client/features/work-items/api/work-items-api";
import { RunPicker } from "@/client/features/work-items/components/run-picker";
import { showsRunPicker } from "@/client/features/work-items/lib/work-log";
import { claudeCodeVersionsText } from "@/shared/claude-code-version-text";

/**
 * 作業ログのいちばん上の行。左に回を選ぶ欄、右に、その回が使った Claude Code の版を置く。
 *
 * 版は、ふつう1つの回の中で変わらないので、起動ごとの見出しではなく、ここで1回だけ言う。値は、ファクトリーが記録したものである。
 * 選べる回が1つなら、欄は置かず、版だけを左に出す。どちらもなければ、何も描かない。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param run 見せている実行。
 * @param hasEntries 作業ログに、見せる件があるか。ないときは、版を出さない。
 * @param onSelectRun 回を選んだときに、実行の ID を渡す。
 */
export function LogRunBar({
  runs,
  run,
  hasEntries,
  onSelectRun,
}: {
  runs: ComponentProps<typeof RunPicker>["runs"];
  run: Pick<Run, "id" | "claudeCodeVersions">;
  hasEntries: boolean;
  onSelectRun: (runId: string) => void;
}) {
  const showsPicker = showsRunPicker(runs);
  const showsVersions = hasEntries && run.claudeCodeVersions.length > 0;
  if (!showsPicker && !showsVersions) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      {showsPicker && (
        <RunPicker runs={runs} value={run.id} onSelect={onSelectRun} />
      )}
      {showsVersions && (
        <p className="text-[13px] text-muted-foreground tabular-nums">
          {claudeCodeVersionsText(run.claudeCodeVersions)}
        </p>
      )}
    </div>
  );
}
