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
  flow: Pick<RunFlow, "deps" | "run" | "stop">,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<NameUses | null> {
  return collectOrNull(flow, () => usesBetween(flow, from, to));
}

/**
 * 監査が見直す PR が変えた名前の使用箇所を、マージのコミットで集める。
 *
 * 差分は、マージのコミットの最初の親から取る。マージのコミットを作る方式でも、1つにまとめる方式でも、PR の変更の全体になる。
 * コミットを1つずつ積む方式(rebase)では、最後のコミットの変更だけになる。一覧が短くなるだけで、誤った場所は増えない。
 *
 * @param flow 実行の流れ。監査の作業項目を持つ。
 * @returns 選んだ名前と場所。監査でない調査と、渡すものがないときと、集められなかったときは null。
 */
export async function collectAuditedNameUses(
  flow: Pick<RunFlow, "deps" | "run" | "stop" | "item">,
): Promise<NameUses | null> {
  const { deps, run, item, stop } = flow;
  return collectOrNull(flow, async () => {
    const merge = deps.mergedAudits.findAuditedMergeCommit(item.id);
    if (merge === undefined) return null;
    const parent = await deps.git.firstParent(run.repository, merge);
    stop.check();
    return parent === null ? null : usesBetween(flow, parent, merge);
  });
}

async function usesBetween(
  { deps, run, stop }: Pick<RunFlow, "deps" | "run" | "stop">,
  from: string,
  to: string,
): Promise<NameUses | null> {
  const changed = changedNames(
    await deps.git.textDiff(run.repository, from, to),
  );
  stop.check();
  const uses = await deps.git.nameUses(run.repository, to, changed.names);
  stop.check();
  return pickNameUses(changed, uses);
}

// 集められなくても、実行は止めない。ログに残して、null にする。
async function collectOrNull(
  { deps, run, stop }: Pick<RunFlow, "deps" | "run" | "stop">,
  collect: () => Promise<NameUses | null>,
): Promise<NameUses | null> {
  try {
    return await collect();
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
