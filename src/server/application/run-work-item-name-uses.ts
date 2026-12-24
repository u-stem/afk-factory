import type { RunFlow } from "@/server/application/run-work-item-flow";
import {
  changedNames,
  type NameUses,
  pickNameUses,
} from "@/server/domain/name-uses";

/**
 * 変えた宣言の名前を、変更が触れていないファイルで使っている場所を集める。
 *
 * レビューと PR の本文を書く段に、影響を見落とさせないための材料として渡す。集められなくても、実行は止めない。
 *
 * @param flow 実行の流れ。
 * @param range 変更の範囲。`from` は起点のコミット、`to` は変更を終えたコミット。どちらも、複製にあること。
 * @returns 選んだ名前と場所。渡すものがないときと、集められなかったときは null。
 */
export async function collectNameUses(
  { deps, run, stop }: Pick<RunFlow, "deps" | "run" | "stop">,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<NameUses | null> {
  try {
    const changed = changedNames(
      await deps.git.textDiff(run.repository, from, to),
    );
    stop.check();
    const uses = await deps.git.nameUses(run.repository, to, changed.names);
    stop.check();
    return pickNameUses(changed, uses);
  } catch (error) {
    // 止めた後の失敗は、誤りではない。止めることは、そのまま通す。
    stop.check();
    deps.logError(
      `Failed to collect the uses of the changed names for run ${run.id}:`,
      error,
    );
    return null;
  }
}
