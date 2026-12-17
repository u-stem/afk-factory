import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { AuditItemDestination } from "@/server/domain/factory-settings";

/**
 * 設定の行き先が、いま使えるかを確かめる。
 *
 * 使えるのは、プロダクトが生きていて、リポジトリがそのプロダクトの作業するリポジトリのときである。
 * プロダクトの拡張リポジトリは、作業するリポジトリではないので、使えない。
 * プロダクトを消した後や、リポジトリを外した後は、設定の値は残るが、使えない。
 * 使えない行き先は、行き先がないものとして扱う。設定は書き換えない。プロダクトを元に戻せば、また使える。
 *
 * @param destination 設定の行き先。null なら、行き先がない。
 * @param products 生きているプロダクトを引く保存先。
 * @returns 使える行き先。使えなければ undefined。
 */
export function resolveAuditItemDestination(
  destination: AuditItemDestination | null,
  products: Pick<ProductRepository, "findById">,
): AuditItemDestination | undefined {
  if (destination === null) return undefined;
  const product = products.findById(destination.productId);
  if (product === undefined) return undefined;
  const registered = product.repositories.some(
    (repository) => repository.fullName === destination.repository,
  );
  return registered ? destination : undefined;
}
