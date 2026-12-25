import type { ScheduledCheckStore } from "@/server/application/ports/scheduled-check-store";

export type DeleteScheduledCheck = (
  productId: string,
  checkId: string,
) =>
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

/**
 * 定期の確認の流し方を消すユースケースを作る。
 *
 * 登録は、リポジトリの設定のファイルにあるので、消えない。もう一度流すには、人がコマンドを認め直す。
 *
 * @param deps 流し方の保存先。
 * @returns プロダクトと流し方の ID を受け取って消す関数。なければ `not_found`。
 */
export function createDeleteScheduledCheck(deps: {
  readonly store: Pick<ScheduledCheckStore, "remove">;
}): DeleteScheduledCheck {
  return (productId, checkId) =>
    deps.store.remove(productId, checkId)
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
