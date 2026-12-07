import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { RepositoryOwner } from "@/server/domain/repository-identity";
import {
  type PreparationView,
  preparationViews,
} from "@/server/domain/repository-preparation";

/**
 * 登録したリポジトリの、準備の表示の値を、名前ごとに返す。
 *
 * 設定の画面の行(`createGetProduct`)と、作業項目の側の文が、同じ値から決まるように、1か所に置く。
 * 設定のファイルの確かめの記憶が「ない」なら、済みの後の表示(`config_missing`)も出す。
 *
 * @param deps 準備の試みの保存先と、設定のファイルの確かめの記憶。
 * @param repositories 表示の値を決めるリポジトリ。
 * @returns リポジトリの `fullName` から、準備の表示の値(出さなければ null)への対応。
 */
export function registeredPreparationViews(
  deps: {
    readonly preparations: Pick<PreparationRecords, "latest">;
    readonly configs: Pick<RepositoryConfigs, "last">;
  },
  repositories: readonly RepositoryOwner[],
): ReadonlyMap<string, PreparationView | null> {
  return preparationViews(
    repositories,
    (repository) => deps.preparations.latest(repository),
    (repository) =>
      deps.configs.last(repository.fullName)?.read.kind === "missing",
  );
}
