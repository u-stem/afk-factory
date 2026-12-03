import { useRouter } from "@tanstack/react-router";

import {
  addRepository,
  type RepositoryCandidate,
} from "@/client/features/products/api/products-api";
import { repositorySaveFeedback } from "@/client/features/products/lib/product-errors";
import { visibleCandidates } from "@/client/features/products/lib/repository-input";
import { useInlineAddForm } from "@/client/hooks/use-inline-add-form";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 最後の登録の結果。読み上げで知らせ、失敗なら欄の周りに出すものも持つ。
 *
 * どちらも、送った文 `submitted` を持つ。
 * 成功では、正式な表記を読み直した一覧から引くときに使う(`addedRepositoryName`)。
 * 失敗では、候補を出すのと、候補を選ばせる文を読むのを、入力がその文と同じ間に限るために使う(`visibleCandidates`、`repositoryAnnouncement`)。
 * 失敗は、読み上げる文と、名前だけの入力の候補と、設定の GitHub の節へのリンクを添えるかも持つ。
 * 候補とリンクを結果に持たせるのは、欄のエラーと同じ描画で出し入れするため。
 */
type LastResult =
  | {
      readonly kind: "added";
      readonly id: string;
      readonly submitted: string;
    }
  | {
      readonly kind: "failed";
      readonly submitted: string;
      readonly text: string;
      readonly candidates: readonly RepositoryCandidate[];
      readonly linksToOwners: boolean;
    };

/**
 * プロダクトの設定の画面で、リポジトリを登録する入力欄の、入力、エラー、候補、保存を扱う。
 *
 * 入力欄の扱いは `useInlineAddForm` に従う。`gh` を待つ数秒の間だけ、保存中の表示を出す。
 * 名前だけの入力が2つ以上の owner で見つかったら、候補を出す。候補を押すと、その正式な表記で同じ流れの登録をする。
 * 候補は、入力がその候補を返した文と同じ間だけ出す。前の入力の候補を押して、別の名前を登録しないため。
 * プロダクトがもうなければ(別のタブで消したなど)、エラーを出さずに読み直す。
 * 画面が「見つかりません」になり、サイドバーからも消える。入力欄は画面と一緒に消えるので、行き場を失ったフォーカスを見出しへ移す。
 *
 * @param productId 登録先のプロダクトの ID。
 * @returns `useInlineAddForm` の戻り値に、次を足したもの。
 *   名前だけの入力の候補 `candidates`(なければ空)、
 *   欄のエラーに設定の GitHub の節へのリンクを添えるか `linksToOwners`。
 *   `save` には、候補を押したときにその正式な表記を渡す。`choosing` は、候補から登録している途中ならその正式な表記。
 *   最後の結果 `lastResult` は、成功なら `kind: "added"` で、登録した ID `id` と送った文 `submitted` を、
 *   失敗なら `kind: "failed"` で失敗の文 `text` を持つ。読み上げる文は `repositoryAnnouncement` で決める。
 *   候補は `lastResult` からではなく `candidates` から読む。今の入力と違う文への候補は、`candidates` の側だけが除くため。
 */
export function useAddRepositoryForm(productId: string) {
  const router = useRouter();
  const form = useInlineAddForm<"repository", LastResult>(async (submitted) => {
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
        result: { kind: "added", id: result.id, submitted },
      };
    }
    const feedback = repositorySaveFeedback(result);
    return {
      kind: "failed",
      errors: feedback.errors,
      result: {
        kind: "failed",
        submitted,
        text: feedback.announcement,
        candidates: feedback.candidates,
        linksToOwners: feedback.linksToOwners,
      },
    };
  });
  const { lastResult } = form;

  return {
    ...form,
    candidates: visibleCandidates(lastResult, form.value),
    linksToOwners:
      lastResult?.kind === "failed" ? lastResult.linksToOwners : false,
  };
}
