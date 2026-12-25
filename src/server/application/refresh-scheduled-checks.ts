import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RefreshConfig } from "@/server/application/refresh-config";
import type { GhFailure } from "@/server/domain/gh-failure";

export type RefreshScheduledChecks = (productId: string) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "unavailable";
      readonly failure: GhFailure;
    }
>;

/**
 * プロダクトのすべてのリポジトリの設定のファイルを読み直し、定期の確認の登録を今のものにするユースケースを作る。
 *
 * 読んだ結果は、設定のファイルの記憶に残り、`createListScheduledChecks` が読む。
 * 使えないリポジトリと、取り込めないリポジトリがあっても、失敗にしない。その行が、読めないことを出す。
 * gh で問い合わせられなければ、そこで止める。残りのリポジトリも、同じ理由で問い合わせられないため。
 *
 * @param deps プロダクトの保存先と、設定のファイルを読み直すもの。
 * @returns プロダクトの ID を受け取り、結果を返す関数。
 */
export function createRefreshScheduledChecks(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly refreshConfig: RefreshConfig;
}): RefreshScheduledChecks {
  return async (productId) => {
    const product = deps.products.findById(productId);
    if (product === undefined) return { ok: false, reason: "not_found" };
    for (const { fullName } of product.repositories) {
      const read = await deps.refreshConfig(productId, fullName);
      if (read.kind === "failed") {
        return { ok: false, reason: "unavailable", failure: read.failure };
      }
    }
    return { ok: true };
  };
}
