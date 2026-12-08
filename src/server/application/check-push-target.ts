import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  checkPushNameRepository,
  runRepositoryTarget,
} from "@/server/application/run-repository-target";

/**
 * push の直前の、向き先の確かめの答え。
 *
 * `clear` は push してよいこと。`blocked` は、push の向かう先が、確かめたリポジトリと同じと言えないこと。
 * `detail` は、失敗の詳細に残す英語の文。
 */
export type PushTargetOutcome =
  | { readonly kind: "clear" }
  | { readonly kind: "blocked"; readonly detail: string };

/** push の直前に、実行の push が向かう先が、正しいリポジトリかを確かめる関数。 */
export type CheckPushTarget = (
  run: Pick<Run, "workItemId" | "repository">,
) => Promise<PushTargetOutcome>;

const CLEAR: PushTargetOutcome = { kind: "clear" };

/**
 * push の直前に、push の向かう先が、正しいリポジトリかを確かめるユースケースを作る。
 *
 * 実行は、改名の後も、動き始めたときの名前(`run.repository`)で push と PR の作成をする。
 * 作業項目が今使うリポジトリの名前(`runRepositoryTarget`)が、その名前と同じなら、確かめずに通す。
 * 違えば(改名の後)、保存したリポジトリの行の GitHub の ID で、実行の名前が同じリポジトリを指すかを確かめる(`checkPushNameRepository`)。
 * 改名の後に古い名前で別のリポジトリが作られると、GitHub は転送せず、push がその別のリポジトリに向かうため。
 * 別のリポジトリを指すか、保存した行がないか、gh で引けなければ、push させない。
 *
 * @param deps 作業項目とプロダクトの保存先、GitHub のリポジトリの問い合わせ。
 * @returns 実行を受け取り、答えを返す関数。
 */
export function createCheckPushTarget(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "list" | "findRepository">;
  readonly github: Pick<GithubRepositories, "findByName">;
}): CheckPushTarget {
  return async (run) => {
    const { productId, repository } = runRepositoryTarget(deps, run);
    // 今の名前が違うのは、プロダクトのリポジトリから決めたとき(改名の後)だけなので、プロダクトは必ずある。
    if (repository === run.repository || productId === null) return CLEAR;
    const row = deps.products.findRepository(productId, repository);
    if (row === undefined) {
      return {
        kind: "blocked",
        detail: `the repository ${repository} that ${run.repository} was renamed to is not registered, so the push target cannot be verified`,
      };
    }
    const named = await checkPushNameRepository(
      deps.github,
      run.repository,
      row.githubId,
    );
    if (named.kind === "same") return CLEAR;
    return {
      kind: "blocked",
      detail:
        named.kind === "failed"
          ? `could not verify the push target ${run.repository} on GitHub: ${named.failure}`
          : `the push target ${run.repository} no longer points at ${repository}`,
    };
  };
}
