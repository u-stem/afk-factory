import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import type { RegistrationsRead } from "@/server/domain/scheduled-check";

/**
 * 設定のファイルを読んだ結果から、定期の確認の登録を取り出す。
 *
 * @param read 設定のファイルを読んだ結果。
 */
export function registrationsOf(read: RepoConfigRead): RegistrationsRead {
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
 * 設定のファイルを最後に読んだ結果から、登録を引くものを作る。GitHub にも git にも触れない。
 *
 * 最後の確かめで使ってはいけなかったか、最後の取り込みに失敗したリポジトリは、前に読めた結果が残っていても、読めないものとする。
 * 古い登録を今のものと見せて、認めさせないためである。
 *
 * @param deps プロダクトの保存先と、設定のファイルの記憶。
 * @returns プロダクトの ID を受け取り、そのプロダクトのリポジトリの登録を引く関数を返す関数。
 */
export function createLastRegistrations(deps: {
  readonly products: Pick<ProductRepository, "listRepositoryChecks">;
  readonly configs: Pick<RepositoryConfigs, "last" | "syncFailed">;
}): (
  productId: string,
) => (repository: {
  readonly id: string;
  readonly fullName: string;
}) => RegistrationsRead {
  return (productId) => {
    const checks = deps.products.listRepositoryChecks(productId);
    return ({ id, fullName }) => {
      const denied = (checks.get(id)?.result ?? "ok") !== "ok";
      if (denied || deps.configs.syncFailed(fullName)) {
        return { kind: "unreadable" };
      }
      const last = deps.configs.last(fullName);
      return last === undefined
        ? { kind: "unread" }
        : registrationsOf(last.read);
    };
  };
}
