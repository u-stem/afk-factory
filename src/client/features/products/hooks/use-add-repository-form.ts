import { useRouter } from "@tanstack/react-router";

import { addRepository } from "@/client/features/products/api/products-api";
import { repositorySaveFailureErrors } from "@/client/features/products/lib/product-errors";
import { useInlineAddForm } from "@/client/hooks/use-inline-add-form";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 読み上げで知らせる、最後の登録の結果。
 *
 * 成功は、登録したリポジトリの ID と、送った入力を持つ。正式な表記は、読み直した一覧から引く(`addedRepositoryName`)。
 */
type Announced =
  | {
      readonly kind: "added";
      readonly id: string;
      readonly submitted: string;
    }
  | { readonly kind: "failed"; readonly text: string };

/**
 * プロダクトの設定の画面で、リポジトリを登録する入力欄の、入力、エラー、保存を扱う。
 *
 * 入力欄の扱いは `useInlineAddForm` に従う。`gh` を待つ数秒の間だけ、保存中の表示を出す。
 * プロダクトがもうなければ(別のタブで消したなど)、エラーを出さずに読み直す。
 * 画面が「見つかりません」になり、サイドバーからも消える。入力欄は画面と一緒に消えるので、行き場を失ったフォーカスを見出しへ移す。
 *
 * @param productId 登録先のプロダクトの ID。
 * @returns `useInlineAddForm` の戻り値。読み上げる結果 `announcement` は、成功なら `kind: "added"` で、
 *   登録した ID `id` と送った入力 `submitted` を、失敗なら `kind: "failed"` で文 `text` を持つ。
 */
export function useAddRepositoryForm(productId: string) {
  const router = useRouter();
  return useInlineAddForm<"repository", Announced>(async (submitted) => {
    const result = await addRepository(productId, { repository: submitted });
    // プロダクトを消すときと同じに扱う(use-delete-product.ts の見つからないとき)。
    if (!result.ok && result.reason === "not_found") {
      await router.invalidate().catch(() => undefined);
      focusMainHeadingIfLost();
      return { kind: "handled" };
    }
    if (result.ok) {
      return {
        kind: "added",
        announced: { kind: "added", id: result.id, submitted },
      };
    }
    const errors = repositorySaveFailureErrors(result);
    return {
      kind: "failed",
      errors,
      announced: {
        kind: "failed",
        text: errors.fields.repository ?? errors.form ?? "",
      },
    };
  });
}
