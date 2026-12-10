import type { GitWorkspace } from "@/server/application/ports/git-workspace";

/**
 * 修正の実行が、設定、拡張、除外、リンク、人の確認が要る変更の印、エージェントへの案内の起点にする、PR の基点を決める。
 *
 * 既定のブランチの先頭(`targetSha`)と、PR のブランチの先頭(`head`)の、共通の祖先を、次の条件で受け入れる。
 * - 着手のコミットが、既定のブランチの先頭の祖先である(既定のブランチが巻き戻されていない)
 * - 共通の祖先が、着手のコミットか、着手のコミットの後の、既定のブランチの最初の親の線上のコミットである
 *
 * 人が「ブランチを最新にする」で既定のブランチを取り込むまでは、着手のコミットと同じになる。
 * 条件を満たさないとき、共通の祖先がちょうど1つに決まらないとき、先頭を知らないとき(この列を足す前の実行)は、着手のコミットにする。
 * 取り込まれた別の PR の途中のコミットは、既定のブランチの祖先でも最初の親の線上にない。
 * その上に積んだブランチが、緩めて戻した設定を、基点として読ませないための条件である。
 * 基点は、着手のコミット以降の、既定のブランチの本線のコミットだけになり、着手のコミットより古くならない。
 * すべて、複製の履歴を偽る置き場を通さずに求める(`GitWorkspace.mergeBase` など)。
 *
 * @param git 履歴を問う ports。
 * @param repository GitHub の `owner/name`。
 * @param startSha PR を作った実行の着手のコミット。
 * @param targetSha 準備のときに知った、既定のブランチの先頭。知らなければ null。
 * @param head PR のブランチの先頭。始めたときのもの。知らなければ null。
 * @returns PR の基点のコミット。git が失敗したときは例外を投げる。
 */
export async function pullRequestBase(
  git: Pick<GitWorkspace, "mergeBase" | "isAncestor" | "firstParentCommits">,
  repository: string,
  startSha: string,
  targetSha: string | null,
  head: string | null,
): Promise<string> {
  if (targetSha === null || head === null) return startSha;
  const found = await git.mergeBase(repository, targetSha, head);
  if (found === undefined || found === startSha) return startSha;
  if (!(await git.isAncestor(repository, startSha, targetSha))) return startSha;
  const mainLine = await git.firstParentCommits(
    repository,
    startSha,
    targetSha,
  );
  return mainLine.includes(found) ? found : startSha;
}
