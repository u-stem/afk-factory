import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  ALREADY_REGISTERED,
  type RepositoryFieldError,
} from "@/server/domain/repository";

type WriteRepositoryResult =
  | { readonly ok: true; readonly value: { readonly id: string } }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly RepositoryFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

/**
 * 正式な表記のリポジトリを、新しい ID と今の時刻で保存し、保存先の結果をユースケースの結果に変える。
 *
 * 登録と「元に戻す」の両方のユースケースが使う。
 *
 * @param deps 保存先と、時刻と ID の ports。
 * @param productId 登録先のプロダクトの ID。
 * @param fullName 確かめ済みの正式な `owner/name`。
 * @returns 保存したら新しい ID を、プロダクトが生きていなければ `not_found` を、
 *   同じプロダクトに登録してあれば `invalid` の `already_registered` を返す。
 */
export function writeRepository(
  deps: {
    readonly repository: ProductRepository;
    readonly clock: Clock;
    readonly idGenerator: IdGenerator;
  },
  productId: string,
  fullName: string,
): WriteRepositoryResult {
  const newRepository = {
    id: deps.idGenerator.generate(),
    productId,
    fullName,
    githubId: null,
    createdAt: deps.clock.now(),
  };
  const written = deps.repository.addRepository(newRepository);
  if (written === "added") return { ok: true, value: { id: newRepository.id } };
  if (written === "product_not_found") {
    return { ok: false, reason: "not_found" };
  }
  return { ok: false, reason: "invalid", errors: [ALREADY_REGISTERED] };
}
