import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { RunContext } from "@/server/application/run-work-item-context";

/**
 * push する変更の、行の数を添えた差分を読む。変更の要約(`toChangeSummary`)の元になる。
 *
 * 記録するだけで、実行の流れは変えない。読めなかったときは、記録を残さず、実行はそのまま進める。
 * 読めなかったことは、ログに残す。実行を失敗にも、一時停止にも、しない。
 * 範囲は、人の確認が要る変更の印を決める変更の一覧(`changesSince`)と同じ(`RunContext.configSha` から `head` まで)にして、大きさと印が同じ差分を指すようにする。
 * push の直前には、新しく待つことを増やさないため、印と同じ場面で先に読み、要約は、印が決まってから、待たずに作る。
 *
 * @param context 検証を通った実行。
 * @param head 差分の終点。push するコミットと同じ、検証済みのコミット。
 * @returns 行の数を添えた差分。読めなければ undefined。
 */
export async function readChangeDiff(
  context: RunContext,
  head: string,
): Promise<readonly TreeDiffEntry[] | undefined> {
  const { deps, run } = context;
  try {
    return await deps.git.treeDiff(run.repository, context.configSha, head);
  } catch (error) {
    deps.logError(`Failed to read the diff of run ${run.id}:`, error);
    return undefined;
  }
}
