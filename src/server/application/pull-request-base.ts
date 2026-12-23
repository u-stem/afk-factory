import type { GitWorkspace } from "@/server/application/ports/git-workspace";

/**
 * 修正の実行が、設定、拡張、除外、リンク、人の確認が要る変更の印、エージェントへの案内の起点にする、PR の基点を決める。
 *
 * 人の確認が要る変更の印の起点だけは、ファクトリーが既定のブランチを取り込んだ実行では、この基点ではなく、取り込んだ先頭にする(`changesBaseOf`)。
 *
 * 既定のブランチの先頭(`targetSha`)と、PR のブランチの先頭(`head`)の、共通の祖先を、次の条件で受け入れる。
 * - 共通の祖先が、着手のコミットを祖先に持つ(既定のブランチが巻き戻されていない)
 * - 共通の祖先が、ファクトリーが記録した、既定のブランチの先頭である(`targetSha`か`recordedTips`)
 *
 * 記録した先頭は、ファクトリー自身の fetch の結果から読んだ値だけなので、どれも本当に先頭だった。
 * 既定のブランチの本線にあっても、先頭だったことのないコミットは、受け入れない。
 * 「Rebase and merge」は、PR のコミットを1つずつ本線に載せるので、途中のコミットが、緩めた設定のまま本線に残る。
 * その上に積んだブランチが、緩めた設定を、基点として読ませないための条件である。
 *
 * 人が「ブランチを最新にする」で、記録した先頭を取り込んだときだけ、基点が動く。
 * 記録していない先頭を取り込んだときは、着手のコミットのままにする。
 * 条件を満たさないとき、共通の祖先がちょうど1つに決まらないとき、先頭を知らないとき(この列を足す前の実行)も、着手のコミットにする。
 * 基点は、着手のコミットより古くならない。
 * すべて、複製の履歴を偽る置き場を通さずに求める(`GitWorkspace.mergeBase` など)。
 *
 * @param git 履歴を問う ports。
 * @param repository GitHub の `owner/name`。
 * @param startSha PR を作った実行の着手のコミット。
 * @param targetSha 準備のときに知った、既定のブランチの先頭。知らなければ null。
 * @param head PR のブランチの先頭。始めたときのもの。知らなければ null。
 * @param recordedTips この PR の修正の実行が、これまでに記録した、既定のブランチの先頭(`RunRepository.targetShas`)。
 * @returns PR の基点のコミット。git が失敗したときは例外を投げる。
 */
export async function pullRequestBase(
  git: Pick<GitWorkspace, "mergeBase" | "isAncestor">,
  repository: string,
  startSha: string,
  targetSha: string | null,
  head: string | null,
  recordedTips: readonly string[],
): Promise<string> {
  if (targetSha === null || head === null) return startSha;
  const found = await git.mergeBase(repository, targetSha, head);
  if (found === undefined || found === startSha) return startSha;
  if (found !== targetSha && !recordedTips.includes(found)) return startSha;
  // 着手のコミットが共通の祖先の祖先でなければ、既定のブランチは、着手の後に巻き戻されている。
  if (!(await git.isAncestor(repository, startSha, found))) return startSha;
  return found;
}
