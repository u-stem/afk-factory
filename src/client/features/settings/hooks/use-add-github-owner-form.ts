import { useRouter } from "@tanstack/react-router";

import { addGithubOwner } from "@/client/features/settings/api/github-owners-api";
import {
  githubOwnerAddRefusal,
  reloadsOnAddFailure,
} from "@/client/features/settings/lib/github-owner-errors";
import { useInlineAddForm } from "@/client/hooks/use-inline-add-form";

/**
 * 読み上げで知らせる、最後の登録の結果。
 *
 * 成功は、登録した名前を持つ。上限に達したかは、読み直した一覧から決める(github-owners-section.tsx)。
 */
type LastResult =
  | { readonly kind: "added"; readonly name: string }
  | { readonly kind: "failed"; readonly text: string };

/**
 * 設定の画面で、GitHub の owner を登録する入力欄の、入力、エラー、保存を扱う。
 *
 * 入力欄の扱いは `useInlineAddForm` に従う。
 * 画面の一覧が古いと分かる断られ方(登録済み、上限)では、一覧を読み直してからエラーを出す(`reloadsOnAddFailure`)。
 * 上限では、欄のエラーを出さず、読み直して出る上限の添え書きに任せる(`githubOwnerAddRefusal`)。
 *
 * @returns `useInlineAddForm` の戻り値。最後の結果 `lastResult` は、成功なら `kind: "added"` で
 *   登録した名前 `name` を、失敗なら `kind: "failed"` で文 `text` を持つ。
 */
export function useAddGithubOwnerForm() {
  const router = useRouter();
  return useInlineAddForm<"name", LastResult>(async (submitted) => {
    const result = await addGithubOwner({ name: submitted });
    if (result.ok) {
      // サーバーは前後の空白だけを除いて保存するので、同じ形で名指す。
      return {
        kind: "added",
        result: { kind: "added", name: submitted.trim() },
      };
    }
    // 読み直しに失敗しても、断られたことは伝える。
    if (reloadsOnAddFailure(result)) {
      await router.invalidate().catch(() => undefined);
    }
    const refusal = githubOwnerAddRefusal(result);
    return {
      kind: "failed",
      errors: refusal.errors,
      result: { kind: "failed", text: refusal.announcement },
    };
  });
}
