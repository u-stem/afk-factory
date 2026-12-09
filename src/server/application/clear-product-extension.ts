import type { ProductRepository } from "@/server/application/ports/product-repository";

type ClearProductExtensionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | { readonly ok: false; readonly reason: "changed" };

export type ClearProductExtension = (
  productId: string,
  input: { readonly githubId: string },
) => ClearProductExtensionResult;

/**
 * プロダクトの拡張リポジトリを外すユースケースを作る。
 *
 * 外すリポジトリの ID を受け取り、今結んでいるものがそれと同じときだけ外す(保存先が、同じトランザクションで確かめる)。
 * 別のリポジトリを結んでいるか、何も結んでいなければ、外さずに断る。
 * 古い画面や「元に戻す」が、別の画面で結んだものを消さないため。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、生きているプロダクトがなければ `not_found` を、
 *   結んでいるものが渡した ID と違うか、何も結んでいなければ `changed` を返す関数。
 */
export function createClearProductExtension(deps: {
  readonly repository: Pick<ProductRepository, "clearExtension">;
}): ClearProductExtension {
  return (productId, input) => {
    const cleared = deps.repository.clearExtension(productId, input.githubId);
    if (cleared === "cleared") return { ok: true };
    return {
      ok: false,
      reason: cleared === "product_not_found" ? "not_found" : "changed",
    };
  };
}
