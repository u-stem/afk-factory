import type { RunContext } from "@/server/application/run-work-item-context";
import {
  type ChangeSummary,
  toChangeSummary,
} from "@/server/domain/change-summary";
import type { ReviewFlag } from "@/server/domain/review-flags";

/**
 * push する変更の、大きさと印の種類を、実行に残す要約にする。
 *
 * 記録するだけで、実行の流れは変えない。差分を読めなかったときは、記録を残さず、実行はそのまま進める。
 * 読めなかったことは、ログに残す。実行を失敗にも、一時停止にも、しない。
 * 差分は、人の確認が要る変更の印を決めた範囲(`RunContext.configSha` から `head` まで)と同じにして、大きさと印が同じ差分を指すようにする。
 *
 * @param context 検証を通った実行。
 * @param head push する検証済みのコミット。
 * @param flags 同じ範囲の変更から決めた、人の確認が要る変更の印。
 * @returns 変更の要約。差分を読めなければ undefined。
 */
export async function summariseChanges(
  context: RunContext,
  head: string,
  flags: readonly ReviewFlag[],
): Promise<ChangeSummary | undefined> {
  const { deps, run } = context;
  try {
    const diff = await deps.git.treeDiff(
      run.repository,
      context.configSha,
      head,
    );
    return toChangeSummary(diff, flags);
  } catch (error) {
    deps.logError(`Failed to summarise the changes of run ${run.id}:`, error);
    return undefined;
  }
}
