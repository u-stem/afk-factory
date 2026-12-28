import {
  changesBaseOf,
  type RunContext,
} from "@/server/application/run-work-item-context";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import {
  changedNames,
  joinNameUses,
  type NameUses,
  pickNameUses,
} from "@/server/domain/name-uses";

/**
 * 変えた宣言の名前を、変更が触れていないファイルで使っている場所を集める。
 *
 * 影響を見落とさせないための材料として、頼みに渡す。渡す相手は、docs/factory/pipeline.md の「変えた名前の使用箇所」にある。集められなくても、実行は止めない。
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
 * コミットを1つずつ積む方式(rebase)では、最後のコミットの変更だけになる。一覧が短くなり、PR の前のコミットが触れた場所も、触れていない場所として出ることがある。
 *
 * @param flow 実行の流れ。監査のタスクを持つ。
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

/**
 * 修正の実行が直す PR が変えた名前の使用箇所を、直す前の先頭で集める。
 *
 * 既定のブランチを取り込んでいない実行では、既定のブランチの先頭との共通の祖先から数える。
 * PR の基点(`configSha`)は、人が PR のブランチを最新にした後も、着手のコミットのままのことがある。そこから数えると、取り込んだだけの変更が混ざる。
 *
 * @param context 準備を終えた、修正の実行。
 * @returns 選んだ名前と場所。渡すものがないときと、集められなかったときは null。
 */
export async function collectRevisedNameUses(
  context: Pick<
    RunContext,
    "deps" | "run" | "stop" | "resolution" | "configSha" | "base"
  >,
): Promise<NameUses | null> {
  const { deps, run, stop, resolution, base } = context;
  return collectOrNull(context, async () => {
    // 先頭は、準備の途中で書くので、読み直す。
    const target =
      resolution === null ? deps.runs.findById(run.id)?.targetSha : null;
    const ancestor =
      target == null
        ? undefined
        : await deps.git.mergeBase(run.repository, target, base);
    stop.check();
    return usesBetween(context, ancestor ?? changesBaseOf(context), base);
  });
}

/**
 * 分けたサブタスクのうち、ほかのサブタスクが変えた名前の使用箇所を、最後のサブタスクの先頭で集める。
 *
 * サブタスクごとに探し、除くのは、その名前を変えたサブタスクが触れたファイルだけである。最後のサブタスクや別のサブタスクが触れたファイルは、合わさって壊れやすい所なので残す。
 *
 * @param flow 最後のサブタスクの実行の流れ。
 * @param diffs ほかのサブタスクの差分の文。
 * @param to 最後のサブタスクの、レビューする先頭のコミット。
 * @returns 選んだ名前と場所。渡すものがないときと、集められなかったときは null。
 */
export async function collectSiblingNameUses(
  flow: Pick<RunFlow, "deps" | "run" | "stop">,
  diffs: readonly string[],
  to: string,
): Promise<NameUses | null> {
  return collectOrNull(flow, async () => {
    const found: (NameUses | null)[] = [];
    for (const diff of diffs) found.push(await usesOf(flow, diff, to));
    return joinNameUses(found);
  });
}

async function usesBetween(
  flow: Pick<RunFlow, "deps" | "run" | "stop">,
  from: string,
  to: string,
): Promise<NameUses | null> {
  const { deps, run, stop } = flow;
  const diff = await deps.git.textDiff(run.repository, from, to);
  stop.check();
  return usesOf(flow, diff, to);
}

// 差分が変えた名前を、コミットの木から探す。
async function usesOf(
  { deps, run, stop }: Pick<RunFlow, "deps" | "run" | "stop">,
  diff: string,
  to: string,
): Promise<NameUses | null> {
  const changed = changedNames(diff);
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
