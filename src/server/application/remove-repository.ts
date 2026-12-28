import type { ProductRepository } from "@/server/application/ports/product-repository";

type RemoveRepositoryResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "in_use" }
  | {
      readonly ok: false;
      readonly reason: "confirm_required";
      readonly workItemCount: number;
    };

export type RemoveRepository = (
  productId: string,
  repositoryId: string,
  input: { readonly confirmed: boolean },
) => RemoveRepositoryResult;

/**
 * プロダクトから、リポジトリを外すユースケースを作る。
 *
 * 論理削除はせず、行を消す。タスクは、リポジトリを ID ではなく正式な表記で指すため。
 * 外すかは、保存先が、使うタスクを数えるのと同じトランザクションで決める(domain の `judgeRepositoryRemoval`)。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、プロダクトかリポジトリがなければ `not_found` を、
 *   進行中、一時停止、確認待ちのタスクが使っていれば `in_use` を、
 *   確かめずに送られ、着手待ち、失敗、マージ後の CI 待ちのタスクが使っていれば、その数を持つ `confirm_required` を返す関数。
 */
export function createRemoveRepository(deps: {
  readonly repository: Pick<ProductRepository, "removeRepository">;
}): RemoveRepository {
  return (productId, repositoryId, input) => {
    const removal = deps.repository.removeRepository(
      productId,
      repositoryId,
      input.confirmed,
    );
    switch (removal.kind) {
      case "removed":
        return { ok: true };
      case "confirm_required":
        return {
          ok: false,
          reason: "confirm_required",
          workItemCount: removal.workItemCount,
        };
      default:
        return { ok: false, reason: removal.kind };
    }
  };
}
