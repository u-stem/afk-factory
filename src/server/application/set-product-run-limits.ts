import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  type RunLimitField,
  validateProductRunLimitsChanges,
} from "@/server/domain/product-run-limits";
import type { FieldError } from "@/server/domain/validation";

type SetProductRunLimitsResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type SetProductRunLimits = (
  id: string,
  input: Partial<Record<RunLimitField, unknown>>,
) => SetProductRunLimitsResult;

/**
 * プロダクトの、1回の実行の時間と金額の上限の上書きを決めるユースケースを作る。
 *
 * 送られた項目だけを確かめて変える。1つでも決まりに合わなければ、何も変えない。
 * null は、上書きをやめ、全体の設定に従うことに戻す。
 * 進行中の実行には効かない。実行は、始めたときと再開したときに読む(`readRunSettings`)。
 *
 * @param deps プロダクトの保存先。
 * @returns 書いたら成功を、決まりに合わなければ `invalid` を、プロダクトがなければ `not_found` を返す関数。
 */
export function createSetProductRunLimits(deps: {
  readonly repository: Pick<ProductRepository, "setRunLimits">;
}): SetProductRunLimits {
  return (id, input) => {
    // 決まりに合うと分かってから、保存先を使う。
    const changes = validateProductRunLimitsChanges(input);
    if (!changes.ok) {
      return { ok: false, reason: "invalid", errors: changes.errors };
    }
    const written = deps.repository.setRunLimits(id, changes.value);
    if (written !== "set") return { ok: false, reason: "not_found" };
    return { ok: true };
  };
}
