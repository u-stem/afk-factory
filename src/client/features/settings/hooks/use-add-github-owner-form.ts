import { addGithubOwner } from "@/client/features/settings/api/github-owners-api";
import { githubOwnerSaveFailureErrors } from "@/client/features/settings/lib/github-owner-errors";
import { githubOwnerAddedMessage } from "@/client/features/settings/lib/github-owner-messages";
import { useInlineAddForm } from "@/client/hooks/use-inline-add-form";

/**
 * 設定の画面で、GitHub の owner を登録する入力欄の、入力、エラー、保存を扱う。
 *
 * 入力欄の扱いは `useInlineAddForm` に従う。
 *
 * @returns `useInlineAddForm` の戻り値。読み上げる結果 `announcement` は、成功も失敗も文 `text` を持つ。
 */
export function useAddGithubOwnerForm() {
  return useInlineAddForm<"name", { readonly text: string }>(
    async (submitted) => {
      const result = await addGithubOwner({ name: submitted });
      if (result.ok) {
        // サーバーは前後の空白だけを除いて保存するので、同じ形で名指す。
        return {
          kind: "added",
          announced: { text: githubOwnerAddedMessage(submitted.trim()) },
        };
      }
      const errors = githubOwnerSaveFailureErrors(result);
      return {
        kind: "failed",
        errors,
        announced: { text: errors.fields.name ?? errors.form ?? "" },
      };
    },
  );
}
