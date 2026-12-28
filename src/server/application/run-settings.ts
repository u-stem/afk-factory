import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { resolveRunLimits } from "@/server/domain/product-run-limits";

/**
 * 1回の実行に効く設定を読む。
 *
 * ファクトリー全体の設定に、タスクのプロダクトの、1回の実行の上限の上書き(`resolveRunLimits`)を重ねる。
 * 上限のほかの項目は、全体の設定のままである。
 * 実行は、始めたときと再開したときに、1回だけ読む。その後にプロダクトか全体の値を変えても、次に始めるか再開するまで効かない。
 *
 * @param deps 全体の設定と、プロダクトの保存先。
 * @param productId タスクのプロダクトの ID。決まっていなければ null で、全体の値が効く。
 * @returns 上限を、効く値にした設定。
 */
export function readRunSettings(
  deps: {
    readonly settings: Pick<FactorySettingsRepository, "get">;
    readonly products: Pick<ProductRepository, "findRunLimits">;
  },
  productId: string | null,
): FactorySettings {
  const factory = deps.settings.get();
  const product =
    productId === null
      ? null
      : (deps.products.findRunLimits(productId) ?? null);
  return { ...factory, ...resolveRunLimits(factory, product) };
}
