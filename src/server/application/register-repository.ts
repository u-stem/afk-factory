import type { CheckCiExposure } from "@/server/application/check-ci-exposure";
import type { Clock } from "@/server/application/ports/clock";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepositoryFieldError } from "@/server/domain/repository";
import { judgeRepositoryAccess } from "@/server/domain/repository-access";

/**
 * 登録するリポジトリの指し方。ふだんは GitHub の ID。
 *
 * `fullName` は、ID を持つ前に登録して外した行を、「元に戻す」で登録し直すときだけ使う。
 */
export type RepositoryReference =
  { readonly githubId: string } | { readonly fullName: string };

/** 登録できなかった理由。`invalid` と `unavailable` は、欄のエラーを持つ。 */
export type RegisterFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly RepositoryFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

/** 登録の結果。成功なら、登録した行の ID を持つ。 */
export type RegisterRepositoryResult =
  | { readonly ok: true; readonly value: { readonly id: string } }
  | RegisterFailure;

function invalid(code: RepositoryFieldError["code"]): RegisterRepositoryResult {
  return {
    ok: false,
    reason: "invalid",
    errors: [{ field: "repository", code }],
  };
}

/**
 * GitHub で確かめ直してから、リポジトリを登録する。登録と「元に戻す」の両方のユースケースが使う。
 *
 * 画面の一覧は信じず、毎回 GitHub に問い合わせる。覚えた結果も使わない。
 * 使ってよければ(`judgeRepositoryAccess`)、GitHub が返した今の名前と ID で書く。確かめた結果は書かない(着手の前に確かめ直す)。
 * 消したプロダクトや、ない ID のために gh を起動しないよう、プロダクトを先に軽く確かめる。
 * gh を待つ間に消されることもあるので、書き込みと同じトランザクションでも、保存先が確かめる。
 * 登録したら、続けて CI の状態を調べて記録する(`checkCiExposure`)。記録した結果は使わない。
 * 応答は、調べ終えてから返す。画面に、すぐ結果を出すため。
 * 調べられなくても(gh の失敗)、登録は取り消さない。状態は、まだ調べていないままになる。
 * 登録したら、着手を確かめさせる(`onMayStart`)。新しいリポジトリの設定のファイルの確かめと案作りを、次の間隔まで待たないため。
 *
 * @param deps 保存先、GitHub の問い合わせ、CI の確かめ、時刻と ID の ports、着手を確かめさせる関数。
 * @param productId 登録先のプロダクトの ID。
 * @param reference 登録するリポジトリの ID か、ID を持たない行の正式な名前。
 * @returns 登録した行の ID か、理由。使ってはいけないか登録済みなら `invalid`、gh で問い合わせられなければ `unavailable`、
 *   プロダクトがなければ `not_found`。
 */
export async function registerRepository(
  deps: {
    readonly repository: Pick<ProductRepository, "findById" | "addRepository">;
    readonly github: Pick<GithubRepositories, "findById" | "findByName">;
    readonly checkCiExposure: CheckCiExposure;
    readonly clock: Clock;
    readonly idGenerator: IdGenerator;
    readonly onMayStart: () => void;
  },
  productId: string,
  reference: RepositoryReference,
): Promise<RegisterRepositoryResult> {
  if (deps.repository.findById(productId) === undefined) {
    return { ok: false, reason: "not_found" };
  }
  const answer =
    "githubId" in reference
      ? await deps.github.findById(reference.githubId)
      : await deps.github.findByName(reference.fullName);
  if (!answer.ok) {
    return {
      ok: false,
      reason: "unavailable",
      errors: [{ field: "repository", code: answer.failure }],
    };
  }
  const { repository, viewerLogin } = answer.value;
  if (repository === null) return invalid("not_found");
  const denial = judgeRepositoryAccess(repository, viewerLogin);
  if (denial !== null) return invalid(denial);
  // ここから書き込みまでは同期で走る。
  const newRepository = {
    id: deps.idGenerator.generate(),
    productId,
    fullName: repository.fullName,
    githubId: repository.githubId,
    createdAt: deps.clock.now(),
  };
  const written = deps.repository.addRepository(newRepository);
  if (written === "added") {
    await deps.checkCiExposure(
      {
        productId,
        fullName: newRepository.fullName,
        githubId: newRepository.githubId,
      },
      { reuse: false },
    );
    deps.onMayStart();
    return { ok: true, value: { id: newRepository.id } };
  }
  if (written === "product_not_found")
    return { ok: false, reason: "not_found" };
  return invalid("already_registered");
}
