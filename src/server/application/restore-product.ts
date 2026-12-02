import type { ProductRepository } from "@/server/application/ports/product-repository";
import { NAME_TAKEN, type ProductFieldError } from "@/server/domain/product";

type RestoreProductResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly errors: readonly ProductFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type RestoreProduct = (id: string) => RestoreProductResult;

/**
 * プロダクトの削除の印を外すユースケースを作る。
 *
 * 印のないプロダクトでも成功にする。「元に戻す」を2度押しても、失敗を出さないため。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、生きている別のプロダクトと名前がぶつかれば `conflict` を、
 *   プロダクトがないか完全に消してあれば `not_found` を返す関数。
 */
export function createRestoreProduct(deps: {
  readonly repository: ProductRepository;
}): RestoreProduct {
  return (id) => {
    const result = deps.repository.restore(id);
    if (result === "restored") return { ok: true };
    if (result === "not_found") return { ok: false, reason: "not_found" };
    return { ok: false, reason: "conflict", errors: [NAME_TAKEN] };
  };
}
