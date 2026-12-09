import { useRouter } from "@tanstack/react-router";

import { setProductExtension } from "@/client/features/products/api/products-api";
import { extensionSaveErrors } from "@/client/features/products/lib/product-errors";
import { useInlineAddForm } from "@/client/hooks/use-inline-add-form";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 最後の結果。成功なら結んだ ID を、失敗なら読み上げる文を持つ。
 *
 * 成功の文は、読み直したプロダクトから正式な表記を引いて決める(`extensionBoundAnnouncement`)。
 */
type LastResult =
  | { readonly kind: "added"; readonly githubId: string }
  | { readonly kind: "failed"; readonly text: string };

/**
 * プロダクトの設定の画面で、候補の一覧から選んだリポジトリを拡張リポジトリに結ぶ欄の、文字、エラー、保存を扱う。
 *
 * 欄の扱いは `useInlineAddForm` に従う。欄の文字は、候補を絞る文字で、送るのは選んだ候補の ID である。
 * GitHub に確かめ直す数秒の間だけ、選んだ行に保存中の表示を出す。
 * プロダクトがもうなければ(別のタブで消したなど)、エラーを出さずに読み直す。
 * 失敗したら `onFailed` を呼ぶ。欄の下のエラーを、重ねて出している一覧が隠さないよう、一覧を閉じるため。
 *
 * @param productId 結び先のプロダクトの ID。
 * @param onFailed 結ぶのに失敗したときに呼ぶ関数。
 * @returns `useInlineAddForm` の戻り値。`save` には、選んだ候補の ID を渡す。
 */
export function useSetExtensionForm(productId: string, onFailed: () => void) {
  const router = useRouter();
  return useInlineAddForm<"extension", LastResult>(async (githubId) => {
    const result = await setProductExtension(productId, { githubId });
    // プロダクトを消すときと同じに扱う(use-delete-product.ts の見つからないとき)。
    if (!result.ok && result.reason === "not_found") {
      await router.invalidate().catch(() => undefined);
      focusMainHeadingIfLost();
      return { kind: "handled" };
    }
    if (result.ok) {
      return { kind: "added", result: { kind: "added", githubId } };
    }
    const errors = extensionSaveErrors(result);
    onFailed();
    return {
      kind: "failed",
      errors,
      result: {
        kind: "failed",
        text: errors.fields.extension ?? errors.form ?? "",
      },
    };
  });
}
