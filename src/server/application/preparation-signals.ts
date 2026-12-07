import type { PreparationAttention } from "@/server/application/attention";
import type { PreparationEntry } from "@/server/application/preparation-entries";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { isSameRepository } from "@/server/domain/repository-identity";
import { preparationView } from "@/server/domain/repository-preparation";

/**
 * 人の出番になっている、リポジトリの準備を集める。
 *
 * 承認待ちの案と、作れなかった案を挙げる。どちらも、人が動くまで、そのリポジトリの作業項目が着手できない。
 * 設定の画面の行と同じ値(`preparationView`)から決めるので、画面が出さない状態(案のない承認待ちなど)は挙げない。
 *
 * 同じリポジトリを複数のプロダクトに登録していても、1つにまとめる。
 * 移る先のプロダクトは、そのリポジトリを登録した、いちばん早く作ったプロダクト(作った時刻、同じなら ID の順)にする。
 * どのプロダクトのどの行から入っても、同じプロダクトへ移すため。
 *
 * @param entries 登録した行と、最新の試み(`readPreparationEntries`)。
 * @param configs 設定のファイルの確かめの記憶。
 * @returns 人の出番の項目。リポジトリの名前の順。
 */
export function listPreparationSignals(
  entries: readonly PreparationEntry[],
  configs: Pick<RepositoryConfigs, "last">,
): readonly PreparationAttention[] {
  const kept: PreparationEntry[] = [];
  for (const entry of entries) {
    const index = kept.findIndex((other) =>
      isSameRepository(other.row, entry.row),
    );
    const other = kept[index];
    if (other === undefined) kept.push(entry);
    else if (entry.rank < other.rank) kept[index] = entry;
  }
  return kept.flatMap(({ row, latest }): PreparationAttention[] => {
    const view = preparationView(
      latest,
      configs.last(row.fullName)?.read.kind === "missing",
    );
    switch (view?.kind) {
      case "awaiting_approval":
        // 承認待ちに入るたびに版が上がる。確かめから戻った案は、新しい条件として知らせ直す。
        return [
          {
            key: `draft:${view.id}:${view.version}`,
            kind: "draft_awaiting_approval",
            repository: row.fullName,
            productId: row.productId,
          },
        ];
      case "failed":
        return [
          {
            key: `draft_failed:${view.id}`,
            kind: "draft_failed",
            repository: row.fullName,
            productId: row.productId,
          },
        ];
      default:
        return [];
    }
  });
}
