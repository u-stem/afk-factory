import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type { Clock } from "@/server/application/ports/clock";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  registerRepository,
  type RegisterRepositoryResult,
} from "@/server/application/register-repository";

export type AddRepository = (
  productId: string,
  input: { readonly githubId: string },
) => Promise<RegisterRepositoryResult>;

/**
 * プロダクトに、候補の一覧から選んだ GitHub のリポジトリを登録するユースケースを作る。
 *
 * 選んだ ID で GitHub に確かめ直してから登録する(`registerRepository`)。
 *
 * @param deps 保存先、GitHub の問い合わせ、CI の確かめ、時刻と ID の ports、登録した後に着手を確かめさせる関数。
 * @returns 登録したら ID を返す関数。理由は `registerRepository` と同じ。
 */
export function createAddRepository(deps: {
  readonly repository: Pick<ProductRepository, "findById" | "addRepository">;
  readonly github: Pick<GithubRepositories, "findById" | "findByName">;
  readonly checkCiExposure: CheckCiExposure;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly onMayStart: () => void;
}): AddRepository {
  return (productId, input) => registerRepository(deps, productId, input);
}
