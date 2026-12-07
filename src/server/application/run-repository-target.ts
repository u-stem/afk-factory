import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { GhFailure } from "@/server/domain/gh-failure";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * プロダクトのリポジトリを、保存先から読む。
 *
 * @param products プロダクトの保存先。
 * @param productId プロダクトの ID。未定なら null。
 * @returns リポジトリの正式な表記。プロダクトが未定か、消えていれば undefined。
 */
export function productRepositories(
  products: Pick<ProductRepository, "list">,
  productId: string | null,
): readonly string[] | undefined {
  return productId === null
    ? undefined
    : products.list().find((product) => product.id === productId)?.repositories;
}

/**
 * 実行の CI とリポジトリを確かめるときの、プロダクトとリポジトリの名前を決める。
 *
 * 再開の前の確かめと、push の直前の確かめが、同じ決め方を使う。
 * 作業項目が今使うリポジトリの名前で引く。改名の後は、実行が古い名前を持ち、保存したリポジトリの行は新しい名前になっているため。
 * 今使うリポジトリが決まらなければ(プロダクトが消えたなど)、実行の名前を使う。
 * 実行は、push と PR の作成を、動き始めたときの名前(`run.repository`)のまま続ける。
 *
 * @param deps 作業項目とプロダクトの保存先。
 * @param run 確かめる実行。
 * @returns 作業項目の生のプロダクトの ID(作業項目がないか未定なら null)と、引くリポジトリの正式な表記。
 */
export function runRepositoryTarget(
  deps: {
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly products: Pick<ProductRepository, "list">;
  },
  run: Pick<Run, "workItemId" | "repository">,
): { readonly productId: string | null; readonly repository: string } {
  const item = deps.workItems.findById(run.workItemId);
  const productId = item?.productId ?? null;
  const repository = effectiveRepository(
    item?.repository ?? null,
    productRepositories(deps.products, productId),
  );
  return { productId, repository: repository ?? run.repository };
}

/**
 * push の向かう名前で GitHub を引き、確かめたリポジトリと同じものを指すかを答える。
 *
 * 実行とリポジトリの準備の試みは、改名の後も、動き始めたときの名前で push と PR の作成をする。
 * 改名の後に、古い名前で別のリポジトリが作られると、GitHub は転送せず、push がその別のリポジトリに向かう。
 * そのため、今の名前で確かめたリポジトリと、push の向かう名前が指すリポジトリの GitHub の ID を比べる。
 * 確かめた側が ID を持たなければ、同じと確かめられないので、別のリポジトリとして扱う。
 * 再開の前の確かめと、push の直前の確かめと、設定の PR の push の前の確かめが、同じ決め方を使う。
 *
 * @param github GitHub のリポジトリの問い合わせ。
 * @param pushName push の向かう名前(実行は `run.repository`、リポジトリの準備の試みは `fullName`)。
 * @param githubId 確かめたリポジトリの GitHub の ID。分からなければ null。
 * @returns `same` は同じリポジトリを指すこと、`different` は別のリポジトリを指すか何も指さないこと、`failed` は gh で引けなかった理由。
 */
export async function checkPushNameRepository(
  github: Pick<GithubRepositories, "findByName">,
  pushName: string,
  githubId: string | null,
): Promise<
  | { readonly kind: "same" }
  | { readonly kind: "different" }
  | { readonly kind: "failed"; readonly failure: GhFailure }
> {
  const answer = await github.findByName(pushName);
  if (!answer.ok) return { kind: "failed", failure: answer.failure };
  const found = answer.value.repository;
  return githubId !== null && found !== null && found.githubId === githubId
    ? { kind: "same" }
    : { kind: "different" };
}
