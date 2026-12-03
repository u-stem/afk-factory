import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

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
 * 成功は、登録したリポジトリの ID と、送った入力を持つ。正式な表記は、読み直した一覧から引く(`addedRepositoryName`)。
 * 失敗は、読み上げる文と、名前だけの入力の候補と、設定の GitHub の節へのリンクを添えるかを持つ。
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
      readonly text: string;
      readonly candidates: readonly RepositoryCandidate[];
      readonly linksToOwners: boolean;
    };

/**
 * プロダクトの設定の画面で、リポジトリを登録する入力欄の、入力、エラー、候補、保存を扱う。
 *
 * 入力欄の扱いは `useInlineAddForm` に従う。`gh` を待つ数秒の間だけ、保存中の表示を出す。
 * 名前だけの入力が2つ以上の owner で見つかったら、候補を出す。候補を押すと、その正式な表記で同じ流れの登録をする。
 * 入力を変えたら、候補を消す。前の入力の候補を押して、別の名前を登録しないため。
 * プロダクトがもうなければ(別のタブで消したなど)、エラーを出さずに読み直す。
 * 画面が「見つかりません」になり、サイドバーからも消える。入力欄は画面と一緒に消えるので、行き場を失ったフォーカスを見出しへ移す。
 *
 * @param productId 登録先のプロダクトの ID。
 * @returns `useInlineAddForm` の戻り値から `setValue` を除き、次を足したもの。
 *   入力を変える `change`、名前だけの入力の候補 `candidates`(なければ空)、
 *   欄のエラーに設定の GitHub の節へのリンクを添えるか `linksToOwners`。
 *   `save` には、候補を押したときにその正式な表記を渡す。`choosing` は、候補から登録している途中ならその正式な表記。
 *   最後の結果 `lastResult` は、成功なら `kind: "added"` で、登録した ID `id` と送った入力 `submitted` を、
 *   失敗なら `kind: "failed"` で読み上げる文 `text` を持つ。
 *   候補は `lastResult` からではなく `candidates` から読む。入力を変えたら消すのは、`candidates` の側だけのため。
 */
export function useAddRepositoryForm(productId: string) {
  const router = useRouter();
  const { setValue, ...form } = useInlineAddForm<"repository", LastResult>(
    async (submitted) => {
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
          text: feedback.announcement,
          candidates: feedback.candidates,
          linksToOwners: feedback.linksToOwners,
        },
      };
    },
  );
  // 入力を変えたときの、最後の結果の `key`(visibleCandidates)。
  const [dismissedKey, setDismissedKey] = useState<number | undefined>(
    undefined,
  );
  const { lastResult } = form;

  const change = (next: string) => {
    setValue(next);
    if (lastResult !== undefined) setDismissedKey(lastResult.key);
  };

  return {
    ...form,
    change,
    candidates: visibleCandidates(lastResult, dismissedKey),
    linksToOwners:
      lastResult?.kind === "failed" ? lastResult.linksToOwners : false,
  };
}
