import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  type ProductIssueLabelFieldError,
  validateProductIssueLabelPrefix,
} from "@/server/domain/issue-label";

type SetProductIssueLabelResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly ProductIssueLabelFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type SetProductIssueLabel = (
  id: string,
  input: { readonly prefix: string | null },
) => SetProductIssueLabelResult;

/**
 * プロダクトの Issue のラベルの接頭辞を決めるユースケースを作る。
 *
 * 空文字と null は、プロダクトの接頭辞を決めず、ファクトリー全体の接頭辞に合わせることを表す。
 * ほかのプロダクトと、使うラベルが重なっても断らない。重なりは、画面が知らせるだけである(`sharedLabelProducts`)。
 * 書いたら、Issue を読み直すよう知らせる。新しいラベルが、リポジトリになければ、読み直す回が作る。
 *
 * @param deps 保存先と、Issue を読み直すよう知らせる関数。
 * @returns 書いたら成功を、決まりに合わなければ `invalid` を、プロダクトがなければ `not_found` を返す関数。
 */
export function createSetProductIssueLabel(deps: {
  readonly repository: Pick<ProductRepository, "setIssueLabelPrefix">;
  /** 接頭辞を書いたときに呼ぶ。次の見張りを待たずに、Issue を読み、ラベルを作るため。 */
  readonly onSaved: () => void;
}): SetProductIssueLabel {
  return (id, input) => {
    // 決まりに合うと分かってから、保存先を使う。
    const prefix = validateProductIssueLabelPrefix(input.prefix);
    if (!prefix.ok) {
      return { ok: false, reason: "invalid", errors: prefix.errors };
    }
    const written = deps.repository.setIssueLabelPrefix(id, prefix.value);
    if (written !== "set") return { ok: false, reason: "not_found" };
    deps.onSaved();
    return { ok: true };
  };
}
