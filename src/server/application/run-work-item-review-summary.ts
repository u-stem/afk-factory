import { readCiLinks } from "@/server/application/held-ci-files";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import { ciFilePaths } from "@/server/application/run-work-item-publish";
import {
  type ChangeSummary,
  toChangeSummary,
} from "@/server/domain/change-summary";
import { reviewFlags } from "@/server/domain/review-flags";

/** レビューする変更の範囲を決める材料。 */
type ReviewRangeTarget = {
  /** PR の取り込み先のブランチの名前。GitHub が返さなかったときは null。 */
  readonly baseRefName: string | null;
  /** 複製を最新にしたときの、既定のブランチの名前。 */
  readonly defaultBranch: string;
  /** 複製を最新にしたときの、既定のブランチの先頭。 */
  readonly defaultSha: string;
  /** レビューする先頭のコミット。取り込み済みで、準備の間は動かない。 */
  readonly headSha: string;
  /** 既定のブランチの設定の `protectedPaths`。設定を読めなければ空。 */
  readonly protectedPaths: readonly string[];
};

/**
 * レビューする PR の差分の、変更の要約を作る。
 *
 * 記録するだけで、レビューの流れは変えない。範囲を決められないときと、読めなかったときは、要約を作らず、レビューはそのまま進める。
 * 読めなかったことは、ログに残す。レビューを失敗にも、一時停止にも、しない。
 * 範囲は、PR の取り込み先のブランチの先頭と、レビューする先頭の、共通の祖先(merge base)から、レビューする先頭までである。
 * GitHub が PR の差分として見せる範囲と同じで、同じリポジトリのブランチの PR も、フォークの PR も、同じ手順で決める。
 * フォークの PR の先頭も、リポジトリの側の参照(`refs/pull/<番号>/head`)から複製に取り込んである(`fetchPullRequestHead`)ためである。
 *
 * 人の確認が要る変更の印は、ほかの人の PR について分かることだけで決める。
 * - 当たりうる印は、ファイルの決め、CI のファイル、既定のブランチの設定の `protectedPaths` である
 * - `closing_reference` と `unread_commits` は、決めない。コミットのメッセージを読まないため
 * 設定は、既定のブランチの先頭から読んだもの(PR の設定ではない)を使う。PR を書いた人が、印を減らせないため。
 *
 * 待つのは、git だけである。取り込み先が既定のブランチと違うときだけ、その先頭を読むために複製を最新にする。
 * 中止と一時停止は、ここでは受けない。呼ぶ側が、戻った後に確かめる。
 *
 * @param flow 実行の流れ。
 * @param target 範囲を決める材料。
 * @returns 変更の要約。範囲を決められないか、読めなければ undefined。
 */
export async function readReviewChangeSummary(
  flow: Pick<RunFlow, "deps" | "run">,
  target: ReviewRangeTarget,
): Promise<ChangeSummary | undefined> {
  const { deps, run } = flow;
  const { baseRefName, headSha } = target;
  if (baseRefName === null) return undefined;
  try {
    const baseTip = await readBaseTip(flow, target, baseRefName);
    if (baseTip === undefined) return undefined;
    const mergeBase = await deps.git.mergeBase(
      run.repository,
      baseTip,
      headSha,
    );
    if (mergeBase === undefined) return undefined;
    // 差分の項目は、変わったファイルの mode も持つので、印を決める変更の一覧にも使う。大きさと印が、同じ差分から決まる。
    const diff = await deps.git.treeDiff(run.repository, mergeBase, headSha);
    const links = await readCiLinks(
      deps.git,
      run.repository,
      mergeBase,
      mergeBase,
    );
    const flags = reviewFlags(
      diff,
      target.protectedPaths,
      ciFilePaths(diff, links),
      { references: [], unread: [] },
    );
    return toChangeSummary(diff, flags);
  } catch (error) {
    deps.logError(
      `Failed to read the change summary of review run ${run.id}:`,
      error,
    );
    return undefined;
  }
}

// 取り込み先のブランチの先頭。ブランチが origin になければ undefined。
// 既定のブランチなら、準備で複製を最新にしたときの先頭を使い、読み直さない。
// ほかのブランチは、複製を最新にして、その fetch の結果から読む。複製の参照は、残ったプロセスが書き換えられるため、読まない。
async function readBaseTip(
  flow: Pick<RunFlow, "deps" | "run">,
  target: ReviewRangeTarget,
  baseRefName: string,
): Promise<string | undefined> {
  if (baseRefName === target.defaultBranch) return target.defaultSha;
  const synced = await flow.deps.git.sync(flow.run.repository, baseRefName);
  if (!synced.ok) throw new Error(synced.detail);
  return synced.branchHead;
}
