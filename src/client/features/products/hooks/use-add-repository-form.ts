import { useRouter } from "@tanstack/react-router";

import { addRepository } from "@/client/features/products/api/products-api";
import { repositorySaveErrors } from "@/client/features/products/lib/product-errors";
import { useInlineAddForm } from "@/client/hooks/use-inline-add-form";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 最後の登録の結果。成功なら登録した ID を、失敗なら読み上げる文を持つ。
 *
 * 成功の文は、読み直した一覧から正式な表記を引いて決める(`addedAnnouncement`)。
 */
type LastResult =
  | { readonly kind: "added"; readonly id: string }
  | { readonly kind: "failed"; readonly text: string };

/**
 * プロダクトの設定の画面で、候補の一覧から選んだリポジトリを登録する欄の、文字、エラー、保存を扱う。
 *
 * 欄の扱いは `useInlineAddForm` に従う。欄の文字は、候補を絞る文字で、送るのは選んだ候補の ID である。
 * GitHub に確かめ直す数秒の間だけ、選んだ行に保存中の表示を出す。
 * プロダクトがもうなければ(別のタブで消したなど)、エラーを出さずに読み直す。
 * 失敗したら `onFailed` を呼ぶ。欄の下のエラーを、重ねて出している一覧が隠さないよう、一覧を閉じるため。
 *
 * @param productId 登録先のプロダクトの ID。
 * @param onFailed 登録に失敗したときに呼ぶ関数。
 * @returns `useInlineAddForm` の戻り値。`save` には、選んだ候補の ID を渡す。
 */
export function useAddRepositoryForm(productId: string, onFailed: () => void) {
  const router = useRouter();
  return useInlineAddForm<"repository", LastResult>(async (githubId) => {
    const result = await addRepository(productId, { githubId });
    // プロダクトを消すときと同じに扱う(use-delete-product.ts の見つからないとき)。
    if (!result.ok && result.reason === "not_found") {
      await router.invalidate().catch(() => undefined);
      focusMainHeadingIfLost();
      return { kind: "handled" };
    }
    if (result.ok) {
      return { kind: "added", result: { kind: "added", id: result.id } };
    }
    const errors = repositorySaveErrors(result);
    onFailed();
    return {
      kind: "failed",
      errors,
      result: {
        kind: "failed",
        text: errors.fields.repository ?? errors.form ?? "",
      },
    };
  });
}
