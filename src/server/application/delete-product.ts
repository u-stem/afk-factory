import type { Clock } from "@/server/application/ports/clock";
import type { ProductRepository } from "@/server/application/ports/product-repository";

type DeleteProductResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type DeleteProduct = (id: string) => DeleteProductResult;

/**
 * プロダクトに削除の印を付けるユースケースを作る。
 *
 * 行は消さない。戻せるようにするため。完全に消すのは、掃除のユースケースである。
 *
 * @param deps 保存先と、時刻の ports。
 * @returns 印を付けたら成功を、プロダクトがないか消してあれば `not_found` を返す関数。
 */
export function createDeleteProduct(deps: {
  readonly repository: ProductRepository;
  readonly clock: Clock;
}): DeleteProduct {
  return (id) =>
    deps.repository.markDeleted(id, deps.clock.now())
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
