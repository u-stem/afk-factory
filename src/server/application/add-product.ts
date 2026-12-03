import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  createProduct,
  NAME_TAKEN,
  type ProductFieldError,
  validateProductName,
} from "@/server/domain/product";

type AddProductResult =
  | { readonly ok: true; readonly value: { readonly id: string } }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "conflict";
      readonly errors: readonly ProductFieldError[];
    };

export type AddProduct = (input: { readonly name: string }) => AddProductResult;

/**
 * プロダクトを追加するユースケースを作る。
 *
 * 返す関数は、値の形(文字列か)を呼び出し側が検査済みであるとする。
 *
 * @param deps 保存先と、時刻と ID の ports。
 * @returns 追加したら ID を、名前が決まりに合わなければ `invalid` を、生きているプロダクトと名前がぶつかれば `conflict` を返す関数。
 */
export function createAddProduct(deps: {
  readonly repository: ProductRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): AddProduct {
  return (input) => {
    // 決まりに合うと分かってから、ID と時刻を使う。合わない入力で ID を使い切らないため。
    const name = validateProductName(input.name);
    if (!name.ok) return { ok: false, reason: "invalid", errors: name.errors };
    const product = createProduct(name.value, {
      generateId: () => deps.idGenerator.generate(),
      now: () => deps.clock.now(),
    });
    if (deps.repository.add(product) === "name_taken") {
      return { ok: false, reason: "conflict", errors: [NAME_TAKEN] };
    }
    return { ok: true, value: { id: product.id } };
  };
}
