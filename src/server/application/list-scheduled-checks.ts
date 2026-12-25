import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ScheduledCheckRoundStore } from "@/server/application/ports/scheduled-check-round-store";
import type { ScheduledCheckStore } from "@/server/application/ports/scheduled-check-store";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { createLastRegistrations } from "@/server/application/scheduled-check-registrations";
import {
  type ScheduledCheckRow,
  scheduledCheckRows,
} from "@/server/domain/scheduled-check";
import type {
  ScheduledCheckProgress,
  ScheduledCheckResult,
} from "@/server/domain/scheduled-check-round";

/** 定期の確認の1行と、登録のあるリポジトリと、流した様子。 */
export type ListedScheduledCheck = ScheduledCheckRow & {
  readonly repository: { readonly id: string; readonly fullName: string };
  /** 流し方を決めていなければ null。 */
  readonly progress: ScheduledCheckProgress | null;
  /** 最近の結果。新しい順。まだ流していないか、流し方を決めていなければ空。 */
  readonly results: readonly ScheduledCheckResult[];
};

export type ListScheduledChecks = (
  productId: string,
) => readonly ListedScheduledCheck[] | undefined;

/**
 * プロダクトの定期の確認の、登録と流し方を並べるユースケースを作る。
 *
 * 登録は、設定のファイルを最後に読んだ結果から取り、GitHub にも git にも触れない。読み直すのは `createRefreshScheduledChecks` である。
 * 使えないか取り込めないリポジトリを、読めないものとする決まりは、`createLastRegistrations` にある。
 *
 * @param deps プロダクトの保存先、流し方の保存先、流した様子の保存先、設定のファイルの記憶。
 * @returns プロダクトの ID を受け取り、リポジトリの順に行を返す関数。プロダクトがなければ undefined。
 */
export function createListScheduledChecks(deps: {
  readonly products: Pick<
    ProductRepository,
    "findById" | "listRepositoryChecks"
  >;
  readonly store: Pick<ScheduledCheckStore, "list">;
  readonly rounds: Pick<
    ScheduledCheckRoundStore,
    "listProgress" | "listResults"
  >;
  readonly configs: Pick<RepositoryConfigs, "last" | "syncFailed">;
}): ListScheduledChecks {
  const lastRegistrations = createLastRegistrations(deps);
  return (productId) => {
    const product = deps.products.findById(productId);
    if (product === undefined) return undefined;
    const settings = deps.store.list(productId);
    const progress = deps.rounds.listProgress(productId);
    const results = deps.rounds.listResults(productId);
    const readOf = lastRegistrations(productId);
    return product.repositories.flatMap(({ id, fullName }) =>
      scheduledCheckRows(
        readOf({ id, fullName }),
        settings.filter((setting) => setting.repositoryId === id),
      ).map((row) => ({
        ...row,
        repository: { id, fullName },
        progress:
          row.setting === null ? null : (progress.get(row.setting.id) ?? null),
        results:
          row.setting === null ? [] : (results.get(row.setting.id) ?? []),
      })),
    );
  };
}
