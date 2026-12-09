import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ExtensionFieldError } from "@/server/domain/repository";
import { judgeRepositoryAccess } from "@/server/domain/repository-access";

/** 結べなかった理由。`invalid` と `unavailable` は、欄のエラーを持つ。 */
type SetProductExtensionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unavailable";
      readonly errors: readonly ExtensionFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type SetProductExtension = (
  productId: string,
  input: { readonly githubId: string },
) => Promise<SetProductExtensionResult>;

function invalid(code: ExtensionFieldError["code"]): SetProductExtensionResult {
  return {
    ok: false,
    reason: "invalid",
    errors: [{ field: "extension", code }],
  };
}

/**
 * プロダクトに、候補の一覧から選んだ GitHub のリポジトリを、拡張リポジトリとして結ぶユースケースを作る。
 *
 * 画面の一覧は信じず、毎回 ID で GitHub に問い合わせ直す。覚えた結果も使わない。
 * 使ってよいかは、作業するリポジトリと同じ決まりで見る(`judgeRepositoryAccess`)。
 * 使ってよければ、GitHub が返した今の名前と ID で結ぶ。前の拡張リポジトリは置き換える。
 * 消したプロダクトや、ない ID のために gh を起動しないよう、プロダクトを先に軽く確かめる。
 * 作業するリポジトリと兼ねないことは、書き込みと同じトランザクションで、保存先が確かめる。
 * 拡張リポジトリの中身は読まない。
 *
 * @param deps 保存先と、GitHub の問い合わせ。
 * @returns 結んだら成功を返す関数。使ってはいけないか、作業するリポジトリなら `invalid`、
 *   gh で問い合わせられなければ `unavailable`、プロダクトがなければ `not_found` を返す。
 */
export function createSetProductExtension(deps: {
  readonly repository: Pick<ProductRepository, "findById" | "setExtension">;
  readonly github: Pick<GithubRepositories, "findById">;
}): SetProductExtension {
  return async (productId, input) => {
    if (deps.repository.findById(productId) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    const answer = await deps.github.findById(input.githubId);
    if (!answer.ok) {
      return {
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: answer.failure }],
      };
    }
    const { repository, viewerLogin } = answer.value;
    if (repository === null) return invalid("not_found");
    const denial = judgeRepositoryAccess(repository, viewerLogin);
    if (denial !== null) return invalid(denial);
    // ここから書き込みまでは同期で走る。
    const written = deps.repository.setExtension(productId, {
      fullName: repository.fullName,
      githubId: repository.githubId,
    });
    if (written === "set") return { ok: true };
    if (written === "product_not_found") {
      return { ok: false, reason: "not_found" };
    }
    return invalid(written);
  };
}
