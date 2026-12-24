import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ScheduledCheckStore } from "@/server/application/ports/scheduled-check-store";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  type RegistrationsRead,
  type ScheduledCheckRow,
  scheduledCheckRows,
} from "@/server/domain/scheduled-check";

/** 定期の確認の1行と、登録のあるリポジトリ。 */
export type ListedScheduledCheck = ScheduledCheckRow & {
  readonly repository: { readonly id: string; readonly fullName: string };
};

export type ListScheduledChecks = (
  productId: string,
) => readonly ListedScheduledCheck[] | undefined;

function registrationsOf(read: RepoConfigRead): RegistrationsRead {
  switch (read.kind) {
    case "missing":
      return { kind: "unreadable" };
    case "invalid":
      return { kind: "invalid" };
    case "present":
      return {
        kind: "present",
        registrations: read.config.scheduledChecks ?? [],
      };
  }
}

/**
 * プロダクトの定期の確認の、登録と流し方を並べるユースケースを作る。
 *
 * 登録は、設定のファイルを最後に読んだ結果から取り、GitHub にも git にも触れない。読み直すのは `createRefreshScheduledChecks` である。
 * 最後の確かめで使ってはいけなかったか、最後の取り込みに失敗したリポジトリは、前に読めた結果が残っていても、読めないものとする。
 * 古い登録を今のものと見せて、認めさせないためである。
 *
 * @param deps プロダクトの保存先、流し方の保存先、設定のファイルの記憶。
 * @returns プロダクトの ID を受け取り、リポジトリの順に行を返す関数。プロダクトがなければ undefined。
 */
export function createListScheduledChecks(deps: {
  readonly products: Pick<
    ProductRepository,
    "findById" | "listRepositoryChecks"
  >;
  readonly store: Pick<ScheduledCheckStore, "list">;
  readonly configs: Pick<RepositoryConfigs, "last" | "syncFailed">;
}): ListScheduledChecks {
  return (productId) => {
    const product = deps.products.findById(productId);
    if (product === undefined) return undefined;
    const settings = deps.store.list(productId);
    const checks = deps.products.listRepositoryChecks(productId);
    const readOf = (id: string, fullName: string): RegistrationsRead => {
      const denied = (checks.get(id)?.result ?? "ok") !== "ok";
      if (denied || deps.configs.syncFailed(fullName)) {
        return { kind: "unreadable" };
      }
      const last = deps.configs.last(fullName);
      return last === undefined
        ? { kind: "unread" }
        : registrationsOf(last.read);
    };
    return product.repositories.flatMap(({ id, fullName }) =>
      scheduledCheckRows(
        readOf(id, fullName),
        settings.filter((setting) => setting.repositoryId === id),
      ).map((row) => ({ ...row, repository: { id, fullName } })),
    );
  };
}
