import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  ALREADY_REGISTERED,
  type RepositoryFieldError,
  validateFullName,
} from "@/server/domain/repository";

type RestoreRepositoryResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly RepositoryFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type RestoreRepository = (
  productId: string,
  input: { readonly fullName: string },
) => RestoreRepositoryResult;

/**
 * 外したリポジトリを、同じ正式な表記で登録し直すユースケースを作る。「元に戻す」で使う。
 *
 * GitHub には問い合わせない。外す前に確かめ済みの値で、#11 がリポジトリを使うたびに確かめ直すため。
 * ID と登録の時刻は新しくなる。並びは `fullName` の順なので、位置は元に戻る。
 *
 * @param deps 保存先と、時刻と ID の ports。
 * @returns 登録したら成功を、`owner/name` の形でないか、すでに登録してあれば `invalid` を、
 *   プロダクトがなければ `not_found` を返す関数。
 */
export function createRestoreRepository(deps: {
  readonly repository: ProductRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): RestoreRepository {
  return (productId, input) => {
    const fullName = validateFullName(input.fullName);
    if (!fullName.ok) {
      return { ok: false, reason: "invalid", errors: fullName.errors };
    }
    const written = deps.repository.addRepository({
      id: deps.idGenerator.generate(),
      productId,
      fullName: fullName.value,
      createdAt: deps.clock.now(),
    });
    if (written === "added") return { ok: true };
    if (written === "product_not_found") {
      return { ok: false, reason: "not_found" };
    }
    // 別のタブで登録し直したときなど。何度試しても直らないので、画面は再試行を置かない。
    return { ok: false, reason: "invalid", errors: [ALREADY_REGISTERED] };
  };
}
