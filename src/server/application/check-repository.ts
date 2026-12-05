import type { Clock } from "@/server/application/ports/clock";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type {
  ProductRepository,
  RepositoryRow,
} from "@/server/application/ports/product-repository";
import type { GhFailure } from "@/server/domain/gh-failure";
import {
  type RepositoryCheck,
  reusableCheck,
} from "@/server/domain/github-cache";
import {
  judgeRepositoryAccess,
  type RepositoryDenial,
} from "@/server/domain/repository-access";
import type { RepositoryIdentity } from "@/server/domain/repository-identity";

/**
 * リポジトリを確かめた答え。
 *
 * `allowed` の `fullName` は今の正式な名前。改名や移動のあとは、新しい名前になる。
 * `githubId` は、そのリポジトリの GitHub の ID。保存した行が ID を持たないまま覚えた結果を使ったときだけ null。
 * `denied` は、使ってはいけない理由。`failed` は、gh で問い合わせられなかった理由。
 */
export type RepositoryCheckOutcome =
  | {
      readonly kind: "allowed";
      readonly fullName: string;
      readonly githubId: string | null;
    }
  | { readonly kind: "denied"; readonly reason: RepositoryDenial }
  | { readonly kind: "failed"; readonly failure: GhFailure };

export type CheckRepository = (
  productId: string | null,
  fullName: string,
  options?: CheckOptions,
) => Promise<RepositoryCheckOutcome>;

/** 確かめ方の指定。`reuse` が false なら、覚えた結果を使わずに GitHub に問い合わせる。既定は true。 */
type CheckOptions = { readonly reuse?: boolean };

/**
 * 着手と再開の前に、使うリポジトリを GitHub で確かめるユースケースを作る。
 *
 * 10 分以内に使ってよいと確かめた結果があれば、問い合わせずに使う(`reusableCheck`)。`reuse` が false なら使わない(再開の前)。
 * ほかは、保存した ID で、ID がなければ名前で問い合わせ、`judgeRepositoryAccess` で判定する。
 * 判定は、保存した行があれば、時刻と一緒に書く。使ってよければ、同じトランザクションで ID と今の名前も書き戻す。
 * gh で問い合わせられなければ、何も書かずに失敗の種類を返す。リポジトリの側の問題ではないため。
 *
 * @param deps リポジトリの保存先、GitHub の問い合わせ、時刻の ports。
 * @returns プロダクトの ID(なければ null)と、リポジトリの正式な名前と、確かめ方の指定を受け取り、確かめた答えを返す関数。
 */
export function createCheckRepository(deps: {
  readonly products: Pick<
    ProductRepository,
    "findRepository" | "recordRepositoryCheck"
  >;
  readonly github: Pick<GithubRepositories, "findById" | "findByName">;
  readonly clock: Clock;
}): CheckRepository {
  // 保存した行があるときだけ、結果を書く。行のないリポジトリ(プロダクトが消えた一時停止の実行など)は、覚えずに毎回問い合わせる。
  const record = (
    row: RepositoryRow | undefined,
    check: RepositoryCheck,
    identity: RepositoryIdentity | null,
  ) => {
    if (row !== undefined) {
      deps.products.recordRepositoryCheck(row.id, { check, identity });
    }
  };

  return async (productId, fullName, options = {}) => {
    const row =
      productId === null
        ? undefined
        : deps.products.findRepository(productId, fullName);
    if (
      options.reuse !== false &&
      row !== undefined &&
      reusableCheck(row.lastCheck, deps.clock.now())
    ) {
      return {
        kind: "allowed",
        fullName: row.fullName,
        githubId: row.githubId,
      };
    }
    const githubId = row?.githubId ?? null;
    const answer =
      githubId === null
        ? await deps.github.findByName(fullName)
        : await deps.github.findById(githubId);
    if (!answer.ok) return { kind: "failed", failure: answer.failure };
    const { repository, viewerLogin } = answer.value;
    const checkedAt = deps.clock.now();
    if (repository === null) {
      record(row, { result: "not_found", checkedAt }, null);
      return { kind: "denied", reason: "not_found" };
    }
    const denial = judgeRepositoryAccess(repository, viewerLogin);
    if (denial !== null) {
      record(row, { result: denial, checkedAt }, null);
      return { kind: "denied", reason: denial };
    }
    record(
      row,
      { result: "ok", checkedAt },
      { githubId: repository.githubId, fullName: repository.fullName },
    );
    return {
      kind: "allowed",
      fullName: repository.fullName,
      githubId: repository.githubId,
    };
  };
}
