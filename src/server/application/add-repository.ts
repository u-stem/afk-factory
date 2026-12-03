import type { Clock } from "@/server/application/ports/clock";
import type { GithubOwnerRepository } from "@/server/application/ports/github-owner-repository";
import type { GithubRepositoryLookup } from "@/server/application/ports/github-repository-lookup";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { writeRepository } from "@/server/application/write-repository";
import {
  isEnvironmentError,
  judgeRepositoryLookups,
  parseRepositoryReference,
  planRepositoryLookup,
  type RepositoryFieldError,
} from "@/server/domain/repository";

type AddRepositoryResult =
  | { readonly ok: true; readonly value: { readonly id: string } }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly RepositoryFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type AddRepository = (
  productId: string,
  input: { readonly repository: string },
) => Promise<AddRepositoryResult>;

/**
 * プロダクトに、GitHub のリポジトリを登録するユースケースを作る。
 *
 * 入力の形、名前だけの入力に owner があるか、プロダクトが生きているかを確かめてから GitHub に問い合わせ、
 * GitHub が返した正式な表記で保存する。
 * 名前だけの入力は、登録したすべての owner の下を同時に問い合わせる。
 * 見つかったもののうち、プロダクトに登録済みのものは除く。残りが2つ以上なら、選び直してもらう。
 * このユースケースだけが非同期になる。`gh` はネットワークを使い、数秒かかることがあるため。
 *
 * @param deps 保存先、GitHub の owner の保存先、GitHub の問い合わせ、時刻と ID の ports。
 * @returns 登録したら ID を返す関数。入力の誤り(`ambiguous` と `owner_required` を含む)は `invalid` を、
 *   `gh` を使えないときは `unavailable` を、プロダクトがなければ `not_found` を返す。
 */
export function createAddRepository(deps: {
  readonly repository: ProductRepository;
  readonly owners: GithubOwnerRepository;
  readonly github: GithubRepositoryLookup;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): AddRepository {
  return async (productId, input) => {
    // 形の合わない入力を、gh の引数に渡さないよう、問い合わせの前に確かめる。
    const reference = parseRepositoryReference(input.repository);
    if (!reference.ok) {
      return { ok: false, reason: "invalid", errors: reference.errors };
    }
    // 名前だけの入力に owner が要ることも、入力の形の誤りと同じく、プロダクトや gh を見る前に分かる。
    const plan = planRepositoryLookup(
      reference.value,
      deps.owners.list().map((owner) => owner.name),
    );
    if (!plan.ok) return { ok: false, reason: "invalid", errors: plan.errors };
    // 消したプロダクトや、ない ID のために gh を起動しないよう、先に軽く確かめる。
    // gh を待つ間に消されることもあるので、書き込みの区間での確かめ(下)も残す。
    const product = deps.repository.findById(productId);
    if (product === undefined) return { ok: false, reason: "not_found" };
    const judged = judgeRepositoryLookups(
      plan.value,
      await deps.github.lookup(plan.value.references),
      product.repositories.map((repository) => repository.fullName),
    );
    if (!judged.ok) {
      const reason = judged.errors.some(isEnvironmentError)
        ? "unavailable"
        : "invalid";
      return { ok: false, reason, errors: judged.errors };
    }
    // ここから書き込みまでは同期で走る。
    // gh を待った後にも、プロダクトが生きているかを、書き込みと同じトランザクションで保存先が確かめる。
    return writeRepository(deps, productId, judged.value);
  };
}
