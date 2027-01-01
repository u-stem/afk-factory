import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import {
  changesBaseOf,
  type RunContext,
} from "@/server/application/run-work-item-context";
import type { TreeChange } from "@/server/domain/ci-files";

/**
 * push する変更の、行の数を添えた差分を読む。変更の要約(`toChangeSummary`)の元になる。
 *
 * 記録するだけで、実行の流れは変えない。読めなかったときは、記録を残さず、実行はそのまま進める。
 * 読めなかったことは、ログに残す。実行を失敗にも、一時停止にも、しない。
 * 範囲は、注意が必要な変更の印を決める変更の一覧(`changesSince`)と同じ(`changesBaseOf` から `head` まで)にして、大きさと印が同じ差分を指すようにする。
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
    return await deps.git.treeDiff(
      run.repository,
      changesBaseOf(context),
      head,
    );
  } catch (error) {
    deps.logError(`Failed to read the diff of run ${run.id}:`, error);
    return undefined;
  }
}

/**
 * 変わったファイルの一覧に、消した行の数を添える。
 *
 * 一覧(`changesSince`)は行の数を持たず、差分(`treeDiff`)は持つ。同じ範囲の2つを、パスで合わせる。
 * 変えたテストのファイルの一覧(`changedTestFiles`)が、行を足しただけの変更を除くために、消した行の数を読む。
 * 差分を読めなかったときと、差分にないパスは、数を添えない。数がなければ、一覧の側は、消した行があるものとして扱う。
 *
 * @param changes 変わったファイルの一覧。
 * @param counted 同じ範囲の、行の数を添えた差分。読めなかったときは undefined。
 * @returns 一覧と同じ順の、消した行の数を添えた一覧。
 */
export function withDeletedLines(
  changes: readonly TreeChange[],
  counted: readonly TreeDiffEntry[] | undefined,
): readonly TreeChange[] {
  if (counted === undefined) return changes;
  const deleted = new Map(counted.map((entry) => [entry.path, entry.deleted]));
  return changes.map((change) => {
    const lines = deleted.get(change.path);
    return lines === undefined ? change : { ...change, deleted: lines };
  });
}
