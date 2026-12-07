import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type { Clock } from "@/server/application/ports/clock";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  type RegisterFailure,
  registerRepository,
  type RepositoryReference,
} from "@/server/application/register-repository";

export type RestoreRepository = (
  productId: string,
  input: RepositoryReference,
) => Promise<{ readonly ok: true } | RegisterFailure>;

/**
 * 外したリポジトリを、登録し直すユースケースを作る。「元に戻す」で使う。
 *
 * 登録と同じく、GitHub で確かめ直してから書く。外してから戻すまでに、条件を満たさなくなっていることがあるため。
 * ID を持たない行を外したときだけ、正式な名前で問い合わせる。
 * ID と登録の時刻は新しくなる。並びは名前の順なので、名前が変わっていなければ、位置は元に戻る。
 *
 * @param deps 保存先、GitHub の問い合わせ、CI の確かめ、時刻と ID の ports、登録した後に着手を確かめさせる関数。
 * @returns 登録し直したら成功を、できなければ `registerRepository` と同じ理由を返す関数。
 */
export function createRestoreRepository(deps: {
  readonly repository: Pick<ProductRepository, "findById" | "addRepository">;
  readonly github: Pick<GithubRepositories, "findById" | "findByName">;
  readonly checkCiExposure: CheckCiExposure;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly onMayStart: () => void;
}): RestoreRepository {
  return async (productId, input) => {
    const result = await registerRepository(deps, productId, input);
    return result.ok ? { ok: true } : result;
  };
}
