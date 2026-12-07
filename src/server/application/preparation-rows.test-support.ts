import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import type { Preparation } from "@/server/domain/repository-preparation";

/**
 * 試みの配列から、リポジトリの最新の試みを選ぶ。`PreparationRecords.latest` の偽物に使う。
 *
 * @param rows 古い順(作った時刻、同じなら ID の順)に並べた試み。
 */
export function latestOf(
  rows: readonly Preparation[],
  repository: RepositoryOwner,
): Preparation | undefined {
  return rows.findLast((row) => isSameRepository(repository, row));
}
