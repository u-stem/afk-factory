import type {
  ListedScheduledCheck,
  ListScheduledChecks,
} from "@/server/application/list-scheduled-checks";
import type { ProductRepository } from "@/server/application/ports/product-repository";

/** 定期の確認の1行と、そのプロダクト。 */
export type ProductScheduledCheck = ListedScheduledCheck & {
  readonly product: { readonly id: string; readonly name: string };
};

export type ListAllScheduledChecks = () => readonly ProductScheduledCheck[];

/**
 * 生きているすべてのプロダクトの、定期の確認の登録と流し方を並べるユースケースを作る。
 *
 * 行の作り方は、1つのプロダクトの一覧と同じである。GitHub にも git にも触れない。
 *
 * @param deps プロダクトの保存先と、1つのプロダクトの行を並べる関数。
 * @returns プロダクト、リポジトリ、設定のファイルの順に、行を返す関数。
 */
export function createListAllScheduledChecks(deps: {
  readonly products: Pick<ProductRepository, "list">;
  readonly list: ListScheduledChecks;
}): ListAllScheduledChecks {
  return () =>
    deps.products.list().flatMap(({ id, name }) =>
      (deps.list(id) ?? []).map((check) => ({
        ...check,
        product: { id, name },
      })),
    );
}
