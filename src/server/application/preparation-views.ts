import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  type PreparationView,
  preparationView,
} from "@/server/domain/repository-preparation";

/** プロダクトと、そのプロダクトに登録したリポジトリの名前から、リポジトリの準備の表示の値を引く関数。出さなければ null。 */
export type PreparationViewOf = (
  productId: string | null,
  repository: string,
) => PreparationView | null;

/** リポジトリの準備の値を引く行。プロダクトが決まらない(消した)ときの行を、そのまま渡せるよう、プロダクトの ID は null を許す。 */
type ViewRow = Omit<StoredRepository, "productId"> & {
  readonly productId: string | null;
};

/**
 * プロダクトのリポジトリの行ごとの、リポジトリの準備の表示の値を、引かれたときだけ決める関数を作る。
 *
 * 設定の画面の行(`createGetProduct`)と、作業項目の側の文が、同じ値から決まるように、1か所に置く。
 * 値は、そのプロダクトの行(GitHub の ID と名前)で最新の試みを引いて決める。
 * 同じリポジトリを複数のプロダクトに登録していて、行の ID や名前が食い違っても、行ごとに別々の値になる。
 * 行は最初に引かれたときに1度だけ読み、値は行ごとに覚える。何も引かれなければ、何も読まない。
 *
 * @param deps リポジトリの準備の試みの保存先と、設定のファイルの確かめの記憶と、行を読む関数。
 * @returns リポジトリの準備の表示の値を引く関数。プロダクトが決まらないか、プロダクトにそのリポジトリの行がなければ null。
 */
export function createPreparationViewOf(deps: {
  readonly preparations: Pick<PreparationRecords, "latest">;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly rows: () => readonly ViewRow[];
}): PreparationViewOf {
  let rows: readonly ViewRow[] | undefined;
  const views = new Map<string, PreparationView | null>();
  return (productId, repository) => {
    const key = `${productId}\u0000${repository}`;
    if (views.has(key)) return views.get(key) ?? null;
    rows ??= deps.rows();
    const row = rows.find(
      (candidate) =>
        candidate.productId === productId && candidate.fullName === repository,
    );
    const view =
      row === undefined
        ? null
        : preparationView(
            deps.preparations.latest(row),
            deps.configs.last(row.fullName)?.read.kind === "missing",
          );
    views.set(key, view);
    return view;
  };
}
