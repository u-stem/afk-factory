import type { Clock } from "@/server/application/ports/clock";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { FieldError } from "@/server/domain/validation";
import {
  applyWorkItemChanges,
  validateWorkItemChanges,
} from "@/server/domain/work-item";

type UpdateWorkItemInput = {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
  readonly description?: string | undefined;
  readonly productId?: string | null | undefined;
  readonly repository?: string | null | undefined;
};

type UpdateWorkItemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type UpdateWorkItem = (
  id: string,
  input: UpdateWorkItemInput,
) => UpdateWorkItemResult;

/**
 * 作業項目の値を変えるユースケースを作る。
 *
 * 返す関数は、値の形を呼び出し側が検査済みであるとする。送られた項目だけを変える。
 * 値が変わらないときは、書かず、更新日時も進めない。
 *
 * @param deps 保存先、プロダクトの保存先、時刻の ports。
 * @returns 変えたら成功を、決まりに合わなければ理由を、項目がなければ `not_found` を返す関数。
 */
export function createUpdateWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  readonly clock: Clock;
}): UpdateWorkItem {
  return (id, input) => {
    // リポジトリは今のプロダクトに照らして確かめるので、確かめる前に今の項目を読む。
    const current = deps.repository.findById(id);
    if (current === undefined) return { ok: false, reason: "not_found" };
    // 決まりに合うと分かってから、時刻を使う。
    const changes = validateWorkItemChanges(input, current, (productId) =>
      deps.products
        .findById(productId)
        ?.repositories.map((repository) => repository.fullName),
    );
    if (!changes.ok) {
      return { ok: false, reason: "invalid", errors: changes.errors };
    }
    const next = applyWorkItemChanges(current, changes.value);
    if (next === undefined) return { ok: true };
    // bun:sqlite は同期で、このユースケースも同期で走る。読んでから書くまでに、他の書き込みは入らない。
    deps.repository.update(id, { ...next, updatedAt: deps.clock.now() });
    return { ok: true };
  };
}
